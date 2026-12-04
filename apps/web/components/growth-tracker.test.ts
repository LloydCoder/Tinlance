import { describe, expect, it } from "vitest";
import { shouldTrackGrowthPath } from "./growth-tracker";

describe("growth analytics path privacy", () => {
  it("excludes bearer-token and authenticated surfaces", () => {
    for (const path of ["/pay/secret-token", "/proposal/secret-token", "/client-onboarding/secret-token", "/admin", "/admin/users", "/portal", "/portal/projects"]) {
      expect(shouldTrackGrowthPath(path)).toBe(false);
    }
  });

  it("tracks public marketing paths", () => {
    for (const path of ["/", "/products", "/engineering/fdse", "/pricing"]) {
      expect(shouldTrackGrowthPath(path)).toBe(true);
    }
  });
});
