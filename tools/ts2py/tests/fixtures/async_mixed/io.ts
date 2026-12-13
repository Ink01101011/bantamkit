// J103-UM1: Node's side of the mixed-mode probe's two kept adapters. ts2py does not compile this
// module; their rows (`promise = true`, and an `[[async_kept]]` row each) point Python at
// `adapters.py`'s `async def pause` / `async def fail_soon`. Each settles after a real timer turn.
export async function pause(label: string): Promise<string> {
  await new Promise((resolve) => setTimeout(resolve, 1));
  return `${label}:unset`;
}

export async function failSoon(why: string): Promise<number> {
  await new Promise((resolve) => setTimeout(resolve, 1));
  throw new Error(`soon ${why}`);
}

export async function hang(label: string): Promise<string> {
  await new Promise((resolve) => setTimeout(resolve, 1));
  return label;
}
