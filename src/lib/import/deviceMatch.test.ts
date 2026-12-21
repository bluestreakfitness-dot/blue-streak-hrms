import { describe, expect, it } from "vitest";
import { matchBranch } from "./deviceMatch";

const branches = [
  { id: "sre", code: "FIT7-SRE", name: "FIT7 Saharanpur", brand: "FIT7" },
  { id: "ynr", code: "FIT7-YNR", name: "FIT7 Yamunanagar", brand: "FIT7" },
  { id: "hdw", code: "FIT7-HDW", name: "FIT7 Haridwar", brand: "FIT7" },
  { id: "knl", code: "ICN-KNL", name: "ICONIC Luxury Gyms, Karnal", brand: "ICONIC" },
  { id: "ddn", code: "ICN-DDN", name: "ICONIC Luxury Gyms, Dehradun", brand: "ICONIC" },
  { id: "ehs", code: "EHS", name: "Eternity Health Studios", brand: "Eternity" },
  { id: "hsc", code: "HSC", name: "Haridwar Sports Complex", brand: "HSC" },
  { id: "rsc", code: "RSC", name: "Roorkee Sports Complex", brand: "RSC" },
];

describe("matchBranch", () => {
  it.each([
    [["ICONIC_DEHRADUN", "ICONIC_DEHRADUN"], "ddn"],
    [["ICONIC_KARNAL"], "knl"],
    [["FIT7_SAHARANPUR"], "sre"],
    [["FIT7_HARIDWAR"], "hdw"],
    [["FIT7_YAMUNANAGAR"], "ynr"],
    [["Eternity_GmsRoad_Dehradun"], "ehs"],
    [["HARIDWAR SPORTS COMPLEX", "HSC_HRD"], "hsc"],
  ])("matches %j", (names, id) => {
    expect(matchBranch(names, branches)).toBe(id);
  });

  it("leaves unclear machines alone", () => {
    expect(matchBranch(["Manual Entry(Attendance)", "ME(Attendance)"], branches)).toBeNull();
    expect(matchBranch(["Mobile"], branches)).toBeNull();
    expect(matchBranch(["Dehradun"], branches)).toBeNull();
    expect(matchBranch([], branches)).toBeNull();
  });
});
