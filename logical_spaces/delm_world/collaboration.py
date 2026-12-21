"""Adapt the pinned DeLM collaboration protocol to configurable team sizes."""
from .upstream import VENDOR
import sys

sys.path.insert(0, str(VENDOR))
from prompts import prompts_n2, prompts_n4


MULTI_START = """The board is ready immediately. The first worker establishes the initial queue
while implementing. Other workers inspect available inputs and interfaces, share
concrete findings, and claim actionable implementation as soon as it is available.
Choose complementary work based on the actual task and current board. These are
starting directions, not permanent roles. Useful available implementation takes
priority over continuing an initial investigation."""

SOLO_START = """The board is ready immediately. You are the only construction worker. Reserve
your scope, implement all required modules, and publish their files through the
board. A single worker can own several logical spaces. No peer handoff is needed;
do not wait for another worker to publish missing modules or interfaces."""

SOLO_HANDOFF = """Use the board to record the required implementation scopes, interface decisions,
and published module snapshots. Complete the entire integrated world yourself.
Do not create work for an absent peer. Publish each usable module and continue
with its remaining dependencies in this same session."""

PEER_STARTUP = """Read the original task and current board. Identify available inputs, interfaces,
and concrete implementation work that does not overlap another owner's scope.
Leave initial queue creation to the first worker; meanwhile share facts that can
unblock implementation. Claim useful published work as soon as it is available.
After the initial handoff, reserve distinct required work when needed. Do not
invent work merely to occupy the roster."""


def collaboration_prompt(task, actor, roster, workspace):
    if not roster or len(set(roster)) != len(roster) or actor not in roster:
        raise ValueError('A nonempty, unique roster containing this actor is required')
    size = len(roster)
    if size == 2:
        return prompts_n2.worker_prompt(task, actor, roster, workspace)
    if size == 4:
        return prompts_n4.worker_prompt(task, actor, roster, workspace)

    # Keep the board protocol intact and adapt only the four-worker role framing.
    common = prompts_n4.COMMON
    role_start = common.index('The board is ready immediately.')
    handoff_start = common.index('Only the first worker creates initial items.')
    startup_start = common.index('Your initial work:')
    handoff = common[handoff_start:startup_start].replace(
        'four initial items', 'an initial item for every worker')
    if size == 1:
        intro = 'You are {worker}, the only agent constructing this world.'
        roles, handoff = SOLO_START, SOLO_HANDOFF + '\n\n'
        startup = 'Implement every required logical space and integrate their interfaces yourself.'
    else:
        intro = f'You are {{worker}}, one of {size} agents solving this task in parallel.'
        roles = MULTI_START
        startup = prompts_n4.STARTUP_A.replace(
            'Do not manufacture four components.', 'Do not manufacture components merely to fill the roster.'
        ) if actor == roster[0] else PEER_STARTUP
    common = common[:role_start] + roles + '\n\n' + handoff + common[startup_start:]
    common = common.replace(
        'You are {worker}, one of four agents solving this task in parallel.', intro
    ).replace('all four workers', 'every worker')
    return task + '\n\n' + common.format(
        worker=actor, roster=', '.join(roster), workspace=workspace, startup=startup,
    ) + '\n'
