/**
 * CSV 打包（zip）。
 *
 * 刻意使用现成的纯 JS 库 fflate（无原生代码，Expo/Metro 可打包），
 * **不手写 ZIP**：ZIP 头 / CRC32 / 中央目录属于「不必要复杂度 + 引入风险」
 * （与 WHO LMS 教训同类：能用现成验证过的实现就绝不自己造）。
 */

import { strToU8, zipSync } from 'fflate';

/** 一个待打包的文本文件（UTF-8） */
export interface ZipEntry {
  fileName: string;
  content: string;
}

/** 把多个文本文件打成一个 zip（返回字节，供分享层写临时文件） */
export function zipFiles(entries: readonly ZipEntry[]): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  for (const e of entries) {
    files[e.fileName] = strToU8(e.content);
  }
  return zipSync(files);
}
