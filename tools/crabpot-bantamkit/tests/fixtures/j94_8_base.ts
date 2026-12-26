/**
 * J94-8: the base module of `j94_8_probe.ts`: an Error class another compiled module of the same
 * call extends (as `skillinstallcore.ts`'s `InstallError` extends `skillfile.ts`'s
 * `SkillFileError`), and one extending it here.
 */
export class BaseError extends Error {
  override name = 'BaseError';
}

export class MidError extends BaseError {
  override name = 'MidError';
}
