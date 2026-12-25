import assert from "node:assert/strict";
import test from "node:test";
import { commandSchema, workspaceSchema, type Command } from "../src/lib/domain";
import { MockCastleApi } from "../src/lib/mock-api";
import { createSeed } from "../src/lib/seed";
import { canAccessOnboarding, ONBOARDING_TEAM, UNASSIGNED_TEAM } from "../src/lib/teams";
import { acceptVerifiedInvitation, applyWorkspaceCommand as apply, scopedWorkspace } from "../src/lib/workspace";

const assign = (employeeId: string, team = ONBOARDING_TEAM) => ({ type: "setMemberTeam", employeeId, team } as const);

test("Listing onboarding uses actual team membership for managers and employees, plus all administrators", () => {
  const state = createSeed();
  assert.deepEqual(state.employees.filter(canAccessOnboarding).map(p => p.id), ["e1", "e6", "e7"]);
  assert.ok(canAccessOnboarding({ role: "Administrator", team: UNASSIGNED_TEAM }));
  for (const role of ["Manager", "Employee"] as const) {
    for (const team of ["Onboarding", " ONBOARDING TEAM ", "Listing Onboarding", "listing  onboarding team"]) {
      assert.ok(canAccessOnboarding({ role, team }));
    }
    for (const team of ["Onboarding support", "New Listing Onboarding Team", UNASSIGNED_TEAM]) {
      assert.equal(canAccessOnboarding({ role, team }), false);
    }
  }
});

test("only administrators can grant or remove team membership without changing roles or project access", () => {
  const state = createSeed();
  for (const id of ["e2", "e3", "e6"]) {
    assert.throws(() => apply(state, id, assign(id)), { status: 403 });
    assert.throws(() => apply(state, id, assign("e7", UNASSIGNED_TEAM)), { status: 403 });
    assert.throws(() => apply(state, id, { type: "updateSettings", input: { teamName: ONBOARDING_TEAM } }), { status: 403 });
  }
  for (const invalid of [
    { ...assign("e3"), role: "Administrator" }, { ...assign("e3"), demoActorId: "e1" },
    { type: "updateSettings", input: { team: ONBOARDING_TEAM } }, assign("e3", " "), assign("e3", "x".repeat(181)),
  ]) assert.equal(commandSchema.safeParse(invalid).success, false);
  assert.throws(() => apply(state, "e1", assign("missing")), { status: 404 });

  for (const id of ["e2", "e3"]) {
    const person = state.employees.find(p => p.id === id)!;
    const granted = apply(state, "e1", assign(id, "onboarding"));
    const member = scopedWorkspace(granted, id).employees.find(p => p.id === id)!;
    assert.deepEqual(member, { ...person, team: ONBOARDING_TEAM, accessRevision: 1 });
    assert.deepEqual(granted.projects, state.projects);
    assert.ok(canAccessOnboarding(member));
    const revoked = apply(granted, "e1", assign(id, UNASSIGNED_TEAM));
    assert.equal(canAccessOnboarding(revoked.employees.find(p => p.id === id)!), false);
    assert.equal(canAccessOnboarding(person), false);
  }
});

test("invitation team survives validation and is independent of the initial project and job title", () => {
  const state = createSeed();
  const input = { name: "Sky", email: "sky@example.org", role: "Manager", team: "onboarding team" } as const;
  const command: Command = { type: "inviteUser", input };
  assert.throws(() => apply(state, "e2", command), { status: 403 });
  const pending = workspaceSchema.parse(apply(state, "e1", command));
  const invite = pending.invitations[0];
  assert.equal(invite.team, ONBOARDING_TEAM);
  const joined = acceptVerifiedInvitation(pending, invite.id);
  const member = joined.employees.find(p => p.id === joined.viewerId)!;
  assert.deepEqual([member.team, member.role], [ONBOARDING_TEAM, "Manager"]);
  assert.ok(canAccessOnboarding(member));
  assert.deepEqual(scopedWorkspace(joined, joined.viewerId).projects, state.projects);
  assert(!joined.projects.some(project => project.memberIds.includes(member.id)));

  const legacy = apply(state, "e1", { type: "inviteUser", input: { ...input, team: undefined, projectId: "p2" } });
  delete legacy.invitations[0].team;
  for (const teamName of [state.settings.teamName, ONBOARDING_TEAM]) {
    legacy.settings.teamName = teamName;
    const accepted = acceptVerifiedInvitation(workspaceSchema.parse(legacy), legacy.invitations[0].id);
    const person = accepted.employees.find(p => p.id === accepted.viewerId)!;
    assert.equal(person.team, teamName === ONBOARDING_TEAM ? UNASSIGNED_TEAM : teamName);
    person.title = ONBOARDING_TEAM;
    assert.equal(canAccessOnboarding(person), false);
  }
});

test("demo role switching retains assignments and enforces administrator permissions", async () => {
  const api = new MockCastleApi(createSeed());
  await api.execute(assign("e3"));
  api.setActor("e3");
  const state = await api.getWorkspace();
  assert.ok(canAccessOnboarding(state.employees.find(p => p.id === state.viewerId)!));
  await assert.rejects(api.execute(assign("e2")), { status: 403 });
  api.setActor("e1");
  const next = await api.execute(assign("e3", UNASSIGNED_TEAM));
  assert.equal(canAccessOnboarding(next.employees.find(p => p.id === "e3")!), false);
});
