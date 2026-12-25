import { expect, it } from "vitest";
import { clientIp } from "../../src/server/http/client-ip";

it.each([
  ["satu alamat", "203.0.113.7", "10.0.0.1", "203.0.113.7"],
  ["IPv6", "2001:db8::1", "10.0.0.1", "2001:db8::1"],
  ["beberapa alamat: hanya yang terakhir (dari proxy)", "1.2.3.4, 203.0.113.7", "10.0.0.1", "203.0.113.7"],
  ["tanpa header", null, "10.0.0.1", "10.0.0.1"],
  ["bukan IP", "sembarang", "10.0.0.1", "10.0.0.1"],
  ["alamat koneksi IPv4 dalam bentuk IPv6", null, "::ffff:127.0.0.1", "127.0.0.1"],
  ["koneksi sudah putus", null, undefined, "tanpa-ip"],
])("%s", (_, header, socket, expected) => {
  expect(clientIp(header, socket)).toBe(expected);
});
