"""One parent directory for synchronized MainWorld4 recording views."""
import os
import uuid
from datetime import datetime, timezone
from .api import HERE, read, write, recording_url, recording_runs


def pair_info(value):
    pair = value.get('catalog', {}).get('simultaneousRecording')
    if value.get('worldId') != 'mainworld4-crossfire-v1' or not pair:
        return None
    uuid.UUID(pair['id'])
    if pair.get('viewPlayerId') not in ('player-1', 'player-2'):
        raise ValueError('Invalid recording view')
    if pair.get('viewPlayerId') != value['catalog'].get('recordingPlayerId'):
        raise ValueError('Recording view mismatch')
    return pair


def pair_directory(value, key):
    """Called under the recording API lock; retries reuse the same view."""
    pair = pair_info(value)
    if not pair:
        return None
    base = recording_runs(value['worldId'])
    base.mkdir(parents=True, exist_ok=True)
    parent = None
    for manifest in base.glob('*/session.json'):
        if read(manifest).get('pairId') == pair['id']:
            parent = manifest.parent
            break
    if parent is None:
        parent = base / key
        parent.mkdir()
        write(parent / 'session.json', {
            'schema': 'mainworld4.paired-recording.v1', 'id': key,
            'pairId': pair['id'], 'created': datetime.now(timezone.utc).isoformat(),
            'views': {}, 'timebase': 'shared sample frame and seconds',
        })
        write(parent / 'index.html', (HERE / 'paired-result.html').read_bytes())
    return parent / pair['viewPlayerId']


def register_view(run, status, player_id):
    parent = run.parent
    status.update(sessionId=parent.name, sessionDirectory=str(parent),
                  sessionUrl=recording_url(parent), viewPlayerId=player_id)
    status.update(directory=str(run), url=recording_url(run))
    write(run / 'status.json', status)
    manifest = read(parent / 'session.json')
    manifest['views'][player_id] = {'id': status['id'], 'directory': player_id,
                                  'url': player_id + '/'}
    write(parent / 'session.json', manifest)
    # IDs remain stable for upload/recovery APIs without adding a second visible
    # recording directory beside the session. Legacy public aliases may coexist.
    index = parent.parent / '.views'
    index.mkdir(exist_ok=True)
    alias = index / status['id']
    if not alias.exists():
        alias.symlink_to(os.path.relpath(run, index), target_is_directory=True)
    elif alias.resolve() != run.resolve():
        raise ValueError('Recording ID already belongs to another view')
    return status
