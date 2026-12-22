import { expect, it } from "bun:test";
import { liveState, setLive, tellUploader } from "./liveMode";

const OFF = { msLeft: 0, started: false };

it("is on for the chosen minutes, for that project only, then off by itself", () => {
  setLive("a", 5, 0);
  expect(liveState("a", 60_000)).toEqual({ msLeft: 240_000, started: false });
  expect(liveState("b", 60_000)).toEqual(OFF);
  expect(liveState("a", 300_000)).toEqual(OFF);
});

it("counts as started once an upload was told, also when it is made longer", () => {
  setLive("a", 5, 0);
  expect(tellUploader("a", 60_000)).toBe(240_000);
  expect(liveState("a", 60_000).started).toBe(true);
  expect(setLive("a", 15, 60_000)).toEqual({ msLeft: 900_000, started: true });
  expect(tellUploader("a", 960_000)).toBe(0);
  expect(setLive("a", 5, 960_000).started).toBe(false);
});

it("can be stopped early and never runs longer than 30 minutes", () => {
  setLive("a", 5, 0);
  expect(setLive("a", 0, 0)).toEqual(OFF);
  expect(tellUploader("a", 1)).toBe(0);
  expect(setLive("a", 500, 0).msLeft).toBe(30 * 60_000);
});
