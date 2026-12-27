"""Python modules generated from `runtime-ts/src` by crabpot (#314, #375). DO NOT EDIT.

Regenerate with `python3 tools/crabpot/build-python.py`; `runtime-py/tests/test_crabpot_fresh.py` fails
when a built module is stale.
"""

try:
    import crabpot_runtime  # noqa: F401
except ModuleNotFoundError as error:
    if error.name != "crabpot_runtime":
        raise
    raise ModuleNotFoundError(
        "No module named 'crabpot_runtime': bantamkit needs its runtime package; "
        'run `pip install "crabpot-runtime==1.0.0"`',
        name="crabpot_runtime",
    ) from None
