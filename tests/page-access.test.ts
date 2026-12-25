import assert from "node:assert/strict";
import test from "node:test";
import { commandSchema, workspaceSchema } from "../src/lib/domain";
import { hasPage, pageIds, fullPage, pageRole } from "../src/lib/page-access";
import { createSeed } from "../src/lib/seed";
import { applyWorkspaceCommand, scopedWorkspace } from "../src/lib/workspace";
import { canAccessOnboarding, ONBOARDING_TEAM } from "../src/lib/teams";

const grant = { type:"setPageAccess", employeeId:"e3", revision:0,
  pageAccess:{ onboarding:true, team:true, projects:true, work:false, messages:false } } as const;
const getJoey = (state:ReturnType<typeof createSeed>) => state.employees.find(p => p.id === grant.employeeId)!;

test("every accessible page grants full capabilities without changing role or team defaults", () => {
  const [admin, manager, employee] = createSeed().employees;
  assert.deepEqual(pageIds.filter(id => !hasPage(employee,id)), ["onboarding","team","reports"]);
  assert.deepEqual(pageIds.filter(id => !hasPage(manager,id)), ["onboarding"]);
  assert(pageIds.every(id => fullPage(admin,id)));
  assert(pageIds.every(id => !hasPage({...admin,accessStatus:"deactivated"},id)));
  for (const person of [
    admin, manager, employee, {...employee,team:ONBOARDING_TEAM}, {...employee,pageAccess:grant.pageAccess},
    {...manager,pageAccess:{dashboard:false,reports:false}}, {...admin,accessStatus:"deactivated" as const},
    {...employee,accessStatus:"removed" as const,pageAccess:{work:true}},
  ]) {
    for (const page of pageIds) {
      assert.equal(fullPage(person,page),hasPage(person,page),page);
      if (hasPage(person,page)) assert.equal(pageRole(person,page),"Administrator",page);
    }
  }
  assert(hasPage({...employee, team:ONBOARDING_TEAM},"onboarding"));
  assert(!canAccessOnboarding({...employee,team:ONBOARDING_TEAM,pageAccess:{onboarding:false}}));
});

test("only real admins may set permissions, and changes are validated, revisioned and logged", () => {
  const state = createSeed();
  for (const actor of ["e2","e3"]) assert.throws(() => applyWorkspaceCommand(state,actor,grant),{status:403});
  assert.throws(() => applyWorkspaceCommand(state,"e1",{...grant,employeeId:"e1"}),{status:403});
  for (const pageAccess of [{access:true},{settings:true},{messages:"yes"},{board:null},{unknown:false}]) {
    assert.equal(commandSchema.safeParse({...grant,pageAccess}).success,false);
  }
  const changed = workspaceSchema.parse(applyWorkspaceCommand(state,"e1",grant));
  const member = getJoey(changed);
  assert.equal(member.role,"Employee");
  assert.equal(member.team,getJoey(state).team);
  assert.equal(member.accessRevision,1);
  assert(canAccessOnboarding(member));
  assert.equal(pageRole(member,"projects"),"Administrator");
  assert(!hasPage(member,"work"));
  assert(!hasPage(member,"messages"));
  assert.equal(changed.accessHistory?.[0].action,"Page access changed");
  assert.match(changed.accessHistory![0].detail,/Messages → Blocked/);
  assert.equal(getJoey(scopedWorkspace(changed,"e2")).pageAccess,undefined);
  assert.deepEqual(getJoey(scopedWorkspace(changed,"e3")).pageAccess,grant.pageAccess);
  assert.throws(() => applyWorkspaceCommand(changed,"e3",{...grant,revision:1}),{status:403});
  assert.throws(() => applyWorkspaceCommand(changed,"e1",grant),{status:409});
  const noOp = applyWorkspaceCommand(changed,"e1",{...grant,revision:1});
  assert.equal(getJoey(noOp).accessRevision,1);
  const reset = applyWorkspaceCommand(noOp,"e1",{...grant,revision:1,pageAccess:{}});
  assert.equal(getJoey(reset).pageAccess,undefined);
  assert(fullPage(getJoey(reset),"work"));
  assert(!fullPage(getJoey(reset),"team"));
  assert(!canAccessOnboarding(getJoey(reset)));
  assert.equal(getJoey(reset).accessRevision,2);
});

test("an explicit deny survives team changes until the admin restores the default", () => {
  const state = applyWorkspaceCommand(createSeed(),"e1",{...grant,pageAccess:{onboarding:false}});
  const assigned = applyWorkspaceCommand(state,"e1",{type:"setMemberTeam",employeeId:"e3",team:ONBOARDING_TEAM,revision:1});
  assert(!hasPage(getJoey(assigned),"onboarding"));
  const reset = applyWorkspaceCommand(assigned,"e1",{...grant,revision:2,pageAccess:{}});
  assert(canAccessOnboarding(getJoey(reset)));
});
