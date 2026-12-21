"""World-specific instructions layered on DeLM's pinned collaboration protocol."""
from .collaboration import collaboration_prompt

DEFAULT_TASK = '''Build an explorable, interactive whitebox town world: 12 city blocks and 48 buildings, with at least 3 having enterable interiors;
include roads and 6 vehicles, 2 of which are driveable. Implement toggleable doors that affect walking collision, a driver camera bound to the vehicle pose,
exclusive seats shared between two Travelers, a pool that continues filling even when offscreen, and construction that progresses with shared world time.
Use a shared world clock and state that can be saved, restored, and reset. Use explicit interfaces between modules, and keep buildings and roads at realistic, navigable scales.
Use procedural loops for repeating structures to keep the code concise. Produce one integrated world.'''


def worker_prompt(task,actor,roster,workspace,context_command):
    instruction=f'''Build an executable Three.js whitebox world from this user request:
{task}

This is a DeLM + Logical Spaces construction task. Read API.txt first.
The framework owns engine.mjs, viewer.mjs, index.html, check.mjs and vendor/.
Create self-contained ES modules only under spaces/<space-id>.mjs; export contract and create(api).
Keep every module file with one publishing owner. Do not edit framework files or peer files.
Declare interfaces early through FACT notes, including module IDs, ports, types and state ownership.
Choose functional boundaries; logical spaces need not be disjoint map regions.
The first worker should publish actionable module work promptly, then implement its own module.
At least two modules must have a real data/event binding and the world must own mutable state.
Read inputs in start/tick/render, never before their providers exist during create().
All changing world state must be registered using the scoped API; do not keep hidden mutable closure state.
Use the primitive geometry API and optional lifecycle/command hooks documented in API.txt.
For driving, expose drive({{throttle,steer,dt}}) and publish pose as {{x,y,z,yaw}}.
Register a seat with poseInput and controlTarget for the built-in driver camera and keyboard controls.
Tag interactive doors with 'door', vehicles with 'vehicle', water with 'water', and construction with 'construction'.
Avoid spending the budget on complex geometry before the basic interactions work.

Your workspace initially has NO generated world modules. A peer's missing files are expected.
Use the board to get published modules with expand/apply when needed for your local check.
node check.mjs validates the assembled local modules; don't call a partial world complete.
However, missing peer modules are not grounds to stall: publish your useful module promptly,
state remaining dependencies, and continue independent required work.
Publish final module files using note or done --attach spaces/<id>.mjs.
Only published modules are collected. Unpublished local files will NOT enter the final world.
The harness assembles one canonical world from the published files and checks it after the workers finish.
Each worker contributes modules; a separate complete-world submission per worker is unnecessary.
The harness may resume your session once with concrete integration failures for repair.

Board command in this native-process backend: {context_command} ACTION ...
The processes have separate workspaces, not separate Docker containers.
Read only your workspace and public framework tooling; don't inspect credentials, other workspaces,
run records, or the harness internals. Do not spawn additional agents.
'''
    text=collaboration_prompt(instruction,actor,roster,str(workspace))
    replacements={
        'sh /tools/context.sh':context_command,
        'Each worker has a separate container, so edits and\ninstalls are local. Every worker submits a complete solution from its own workspace.':
            'Each worker has its own workspace. Publish module contributions; the harness assembles one world.',
        'Each worker has a separate container, so edits, installed dependencies, and service\nstate are local. Every worker submits a complete solution from its own workspace.':
            'Each worker has its own workspace. Publish module contributions; the harness assembles one world.',
        'A peer still working does not block a complete local submission.':
            'Finish by publishing your owned modules and stating unresolved dependencies; the harness handles final integration.',
        'Other workers still working do not block your submission.':
            'Publish your owned modules and state unresolved dependencies; the harness handles final integration.',
    }
    for before,after in replacements.items():text=text.replace(before,after)
    return text
