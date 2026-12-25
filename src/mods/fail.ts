/** 模组校验失败。code 供测试与界面判断，at 指出位置。 */
export class ModError extends Error {
  constructor(readonly code: string, readonly at: string, message: string) {
    super(message);
  }
}
export const fail = (code: string, at: string, message: string): never => {
  throw new ModError(code, at, message);
};
