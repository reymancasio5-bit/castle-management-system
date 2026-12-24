import { deletedMemberId, type Employee } from "@/lib/domain";
import { isActiveMember } from "@/lib/teams";

// Keep a saved assignment visible when editing unrelated fields, without
// offering that account as a new assignment.
export function MemberOptions({ people, currentId }: { people: Employee[]; currentId?: string }) {
  const options = people.map(person => {
    const active = isActiveMember(person);
    if (!active && person.id !== currentId) return null;
    return <option key={person.id} value={person.id} disabled={!active}>
      {person.name}{!active && " (inactive)"}
    </option>;
  });
  return <>{currentId === deletedMemberId && <option value={deletedMemberId} disabled>Deleted user</option>}{options}</>;
}
