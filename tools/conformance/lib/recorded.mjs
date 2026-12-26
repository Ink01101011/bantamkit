/**
 * What the Python package records depends on how the interpreter finds it: `<python> -E -P -m
 * bantamkit.mcpserver` from an install, no `-E` and one `note   :` line where it is on `PYTHONPATH`
 * only. A harness interpreter may be either, so the suites compare the recorded texts after this one;
 * the forms themselves are pinned over a real environment in the `install` suite and in
 * `runtime-py/tests/test_module_path.py`.
 */
export const eitherForm = (text) =>
  text
    .replace(/^ {2}note {3}: [^\n]*\n?/gm, '')
    .split(' -E -P -m bantamkit.mcpserver').join(' -P -m bantamkit.mcpserver')
    .split('["-E", "-P", "-m", "bantamkit.mcpserver"]').join('["-P", "-m", "bantamkit.mcpserver"]')
    .replace(/\[\s*"-E",(\s*)"-P",\s*"-m",\s*"bantamkit\.mcpserver"/g, (all) => all.replace(/"-E",\s*/, ''))
    .split('[-E] [-P] [-m] [bantamkit.mcpserver]').join('[-P] [-m] [bantamkit.mcpserver]');
