// One person, one name (Dave, 2026-12-22: "names and roles must come from
// one record and show the same everywhere they appear").
//
// A board seat has a name typed on it, a donor record it can be linked to
// and a sign-in it can be linked to, each with a name of its own, and
// changing one never changed the others. A linked seat reads its name from
// the person: their sign-in's, else their donor record's. Only a seat
// linked to nobody is called what was typed on it. Every screen that names
// a seat comes through here. Held by src/laws/sweepRolesLaws.test.ts.

import type { SupabaseClient } from "@supabase/supabase-js";
import { displayName } from "@/lib/copy/personName";
import { chunks } from "@/lib/data/readAll";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = SupabaseClient<any, any, any>;

export interface NamedSeat {
  name: string;
  donor_id: string | null;
  user_id: string | null;
}

export type SeatNameSource = "sign-in" | "donor record" | null;

export function seatNameFrom(typed: string, signIn: string | null | undefined, donor: string | null | undefined): { name: string; source: SeatNameSource } {
  if (signIn?.trim()) return { name: signIn.trim(), source: "sign-in" };
  if (donor?.trim()) return { name: displayName(donor.trim()), source: "donor record" };
  return { name: typed, source: null };
}

// The same rows with the name each seat reads as, and where it came from.
export async function withSeatNames<T extends NamedSeat>(client: Client, orgId: string, seats: readonly T[]): Promise<(T & { nameSource: SeatNameSource })[]> {
  const names = async (table: "users" | "donors", ids: (string | null)[]): Promise<Map<string, string | null>> => {
    const out = new Map<string, string | null>();
    for (const some of chunks([...new Set(ids.filter((id): id is string => !!id))])) {
      const { data } =
        table === "users" ? await client.from("users").select("id, full_name").in("id", some) : await client.from("donors").select("id, name").eq("org_id", orgId).in("id", some);
      for (const r of (data ?? []) as { id: string; full_name?: string | null; name?: string | null }[]) out.set(r.id, r.full_name ?? r.name ?? null);
    }
    return out;
  };
  const [signIns, donors] = await Promise.all([names("users", seats.map((s) => s.user_id)), names("donors", seats.map((s) => s.donor_id))]);
  return seats.map((s) => {
    const { name, source } = seatNameFrom(s.name, s.user_id ? signIns.get(s.user_id) : null, s.donor_id ? donors.get(s.donor_id) : null);
    return { ...s, name, nameSource: source };
  });
}
