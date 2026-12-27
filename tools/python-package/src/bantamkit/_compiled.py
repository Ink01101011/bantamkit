"""What `bantamkit` puts right in its runtime when the generated modules are compiled with mypyc.

`bantamkit` imports this module on a compiled build only, before anything can start a thread.
"""

from _thread import RLock  # `threading` is a module more to load at every start

__all__ = ["fill_tables_under_a_lock"]


def fill_tables_under_a_lock() -> None:
    """Let one thread at a time ask `crabpot_runtime` for the functions of a compiled module.

    `crabpot-runtime` 1.0.0 keeps a table per compiled module, stores it empty and fills it after:
    a second thread that asks in between finds nothing, and its call (a `memory_save`, say) is
    refused with "compiled with mypyc without its .py beside it". The runtime looks
    `_js_md_table` up at each call, so one put in its place is used. This can go with a pinned
    crabpot-runtime that has crabpot #106 fixed; a runtime without the name is left as it is."""
    try:
        from crabpot_runtime import _modern
    except ImportError:
        return
    table_of = getattr(_modern, "_js_md_table", None)
    if table_of is None:
        return
    lock = RLock()

    def _js_md_table(module):
        with lock:
            return table_of(module)

    _modern._js_md_table = _js_md_table


fill_tables_under_a_lock()
