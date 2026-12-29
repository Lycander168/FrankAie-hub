import { assertEquals, assertThrows } from "@std/assert";
import { Buffer } from "node:buffer";
import office from "officecrypto-tool"; // 只用來做測試檔，和要測的程式是不同實作
import { unlock, UnlockError } from "./unlock.ts";

// 超過一個 4096 分段，而且長度不是 16 的倍數
const plain = Buffer.concat([Buffer.from("PK\x03\x04"), Buffer.alloc(9001, "蝦皮訂單")]);

for (const type of ["agile", "standard"] as const) {
  Deno.test(`解開 ${type} 加密，密碼錯誤時說明`, () => {
    const locked = office.encrypt(plain, type === "standard" ? { password: "test-中文1", type } : { password: "test-中文1" });
    assertEquals(Buffer.compare(Buffer.from(unlock(locked, "test-中文1")), plain), 0);
    assertThrows(() => unlock(locked, "wrong"), UnlockError, "密碼不正確");
  });
}
