"""Region contracts and reproducible offline additions for exploration mode."""
import json
import math
from pathlib import Path


HUB = 'ls-frontier'


def region_id(x, z):
    def part(value):return ('p' if value>=0 else 'm')+str(abs(value))
    return 'r-x'+part(x)+'-z'+part(z)


def anchor_source(anchor, bounds):
    x0,z0,x1,z1=bounds;cx,cz=(x0+x1)/2,(z0+z1)/2
    return f'''export const contract={{id:{json.dumps(anchor)},summary:'Region ground and shared road connectors',owns:[],
 requires:{{clock:{{from:'{HUB}.clock',type:'number'}}}},provides:{{bounds:'json',clock:'number'}}}};
export function create(api){{
 api.entity({{id:'{anchor}/ground',position:[{cx},-.25,{cz}],size:[{x1-x0},.5,{z1-z0}],color:'#bdc8b6',tags:['ground']}});
 api.entity({{id:'{anchor}/road-x',position:[{cx},.01,{cz}],size:[{x1-x0},.02,8],color:'#89908e',tags:['road']}});
 api.entity({{id:'{anchor}/road-z',position:[{cx},.02,{cz}],size:[8,.02,{z1-z0}],color:'#89908e',tags:['road']}});
 api.provide('bounds',()=>({{minX:{x0},minZ:{z0},maxX:{x1},maxZ:{z1},centerX:{cx},centerZ:{cz}}}));
 api.provide('clock',()=>api.input('clock'));return {{}};
}}
'''


def hub_source(origin,size):
    x,z=origin
    return f'''export const contract={{id:'{HUB}',summary:'Shared clock and initial exploration ground',owns:[],provides:{{clock:'number'}}}};
export function create(api){{api.provide('clock',()=>api.time());
 api.entity({{id:'{HUB}/ground',position:[{x},-.4,{z}],size:[{size},.6,{size}],color:'#bdc8b6',tags:['ground']}});return {{}};}}
'''


def demo_modules(extension):
    anchor=extension['anchor'];[x0,z0,x1,z1]=extension['bounds']
    cx,cz=(x0+x1)/2,(z0+z1)/2;offset=(x1-x0)*.23
    building=anchor+'-buildings';garden=anchor+'-garden'
    return {
      'spaces/'+building+'.mjs':f'''export const contract={{id:'{building}',summary:'Offline growing district buildings',owns:['{building}.progress'],
 requires:{{bounds:{{from:'{anchor}.bounds',type:'json'}},clock:{{from:'{anchor}.clock',type:'number'}}}},provides:{{progress:'number'}}}};
export function create(api){{api.defineState('{building}.progress',0);api.provide('progress',()=>api.getState('{building}.progress'));
 for(let i=0;i<4;i++)api.entity({{id:'{building}/house-'+i,position:[{cx}+(i%2?1:-1)*{offset},4,{cz}+(i<2?-1:1)*{offset}],size:[18,8,16],collider:true,color:'#dce4d4',tags:['building']}});
 return {{tick(dt){{api.setState('{building}.progress',Math.min(1,api.getState('{building}.progress')+dt/120));}}}};}}
''',
      'spaces/'+garden+'.mjs':f'''export const contract={{id:'{garden}',summary:'Offline persistent district fountain',owns:['{garden}.water'],
 requires:{{bounds:{{from:'{anchor}.bounds',type:'json'}},progress:{{from:'{building}.progress',type:'number'}}}},provides:{{waterLevel:'number'}}}};
export function create(api){{api.defineState('{garden}.water',.1);api.provide('waterLevel',()=>api.getState('{garden}.water'));
 api.entity({{id:'{garden}/water',position:[{cx+offset},.2,{cz-offset*.5}],size:[10,.2,8],color:'#79b9ca',tags:['water']}});
 return {{tick(dt){{api.setState('{garden}.water',Math.min(1,api.getState('{garden}.water')+dt*.01));}},
 render(){{api.updateEntity('{garden}/water',{{position:[{cx+offset},api.getState('{garden}.water'),{cz-offset*.5}]}});}}}};}}
'''}


def load_request(path):
    request=json.loads(Path(path).read_text());base=Path(request['base_world']).resolve()
    manifest=json.loads((base/'manifest.json').read_text())
    seeds={}
    for name in manifest['modules']:
        relative=Path(name)
        if len(relative.parts)!=2 or relative.parts[0]!='spaces' or relative.suffix!='.mjs' or '..' in relative.parts:
            raise ValueError('Invalid base-world module path')
        source=(base/relative).resolve()
        if not source.is_relative_to(base):raise ValueError('Base-world module escapes its artifact')
        seeds[name]=source.read_text()
    bounds=request['bounds']
    if len(bounds)!=4 or not all(isinstance(v,(int,float)) and math.isfinite(v) for v in bounds):raise ValueError('Invalid region bounds')
    anchor=region_id(*request['cell'])
    extension=dict(anchor=anchor,bounds=bounds,base_modules=list(seeds))
    seeds['spaces/'+anchor+'.mjs']=anchor_source(anchor,bounds)
    extension['seed_modules']=list(seeds)
    task=f'''Extend the existing shared world with one new region. The existing modules and a harness-owned region anchor
are already present in spaces/ and published by world-seed. Never edit, replace or republish changed seed files.
Create new application modules whose IDs start with '{anchor}-'. Every new module must depend directly or transitively
on {anchor}.bounds (json), and at least one new application module must own registered dynamic state.
The region bounds are {json.dumps(bounds)} in [minX,minZ,maxX,maxZ] meters. Keep ALL new geometry inside this region.
The anchor provides ground and continuous eight-meter-wide roads across its center in both X and Z.
Keep colliders out of both center road strips (centerX +/-4 and centerZ +/-4) so neighboring districts stay connected.
The anchor also provides clock:number. Reuse these interfaces; do not create a second global clock or call setSpawn.
Build an explorable district with buildings, outdoor details and at least one persistent interactive or evolving system.
Initialize time-dependent state from api.time() or use tick(dt); existing world time is already advancing.
Only publish your new modules. Workers may divide the new district into complementary functional spaces.
The user's overall world direction is: {request['theme']}
'''
    return extension,seeds,task


def publish_demo(board,roster,extension):
    for index,(path,content) in enumerate(demo_modules(extension).items()):
        actor=roster[index%len(roster)]
        item=board.reserve(actor,'Offline expansion '+path,'Publish deterministic region module')['item']
        board.done(actor,item,'Offline region fixture; no model request',[dict(path=path,content=content,mode='-')])
