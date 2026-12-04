import { describe, it, expect } from "vitest";
import { driverDisplayStatus } from "./queries";

describe("driverDisplayStatus", () => {
  it("is active only when the account is active AND KYC is approved", () => {
    expect(driverDisplayStatus({ status: "active", kycStatus: "approved" })).toBe("active");
  });
  it("is pending when the account is active but KYC is not approved", () => {
    expect(driverDisplayStatus({ status: "active", kycStatus: "pending" })).toBe("pending");
    expect(driverDisplayStatus({ status: "active", kycStatus: "rejected" })).toBe("pending");
    expect(driverDisplayStatus({ status: "active", kycStatus: "expired" })).toBe("pending");
  });
  it("is pending when the account itself is pending, even with KYC approved", () => {
    expect(driverDisplayStatus({ status: "pending", kycStatus: "approved" })).toBe("pending");
  });
  it("keeps blacklisted as blacklisted whatever the KYC", () => {
    expect(driverDisplayStatus({ status: "blacklisted", kycStatus: "approved" })).toBe("blacklisted");
  });
});