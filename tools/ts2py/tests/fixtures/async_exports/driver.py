# J103-UM5: the Python driver of tests/j103_um5.rs (`driver.mjs` is Node's): one line per host
# scenario (what `build_server` answered, then the whole log), then the PUBLIC sync names called
# as a Python caller calls them, where Node awaits the same names. A host that waits more than
# 20 s fails instead of hanging.
import asyncio
import faulthandler
import sys

sys.path.insert(0, sys.argv[1])
from pkg import _ts2py_adapters as a
from pkg import drafter as d
from pkg import render as r
from pkg import server as m

# A wait that never ends (a crossing that deadlocks) fails the run instead of hanging it.
faulthandler.dump_traceback_later(120, exit=True)

SCENARIOS = [
    "sampling",
    "empty",
    "refused",
    "fallback",
    "boom",
    "gate",
    "tune",
    "undeclared",
    "list",
    "badaction",
    "unknown",
    "interleave",
]
for name in SCENARIOS:
    host = a.make_host(name != "undeclared", d.note)
    n = m.build_server(host)
    asyncio.run(asyncio.wait_for(a.serve(host, name, m.FixtureError), 20))
    print(name, n, "|", d.log_line())


def sync_sampler(system, user):
    return "sync " + user


print("render", r.render("approve", "notes", False, sync_sampler), "|", d.log_line())
print("render list", r.render(None, None, False), "|", d.log_line())
print("render none", r.render("tune", "notes", True, None), "|", d.log_line())
out = d.draft("notes", d.default_chain(sync_sampler, True))
print("draft", out["drafter"], out["ok"], out["text"], out["handoff"], "|", d.log_line())
out = d.improve(["narrow"], "notes", d.default_chain(None, True, False))
print("improve", out["drafter"], out["ok"], out["text"], out["handoff"], "|", d.log_line())
print(
    "ask",
    d.SamplingDrafter(sync_sampler).ask("s", "u"),
    d.EndpointDrafter("m2").ask("s", "u"),
    "|",
    d.log_line(),
)
try:
    d.SamplingDrafter(None).ask("s", "u")
except d.Unreachable as e:
    print("ask error", e.message, isinstance(e, d.Unreachable), "|", d.log_line())
try:
    r.render(7, "x", False)
except TypeError as e:
    print("render error", e.message, "|", d.log_line())
