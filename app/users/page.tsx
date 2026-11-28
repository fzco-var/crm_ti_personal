import type { Metadata } from "next";
import { roles } from "@/data/roles";
import { UsersList } from "@/features/users/components/users-list";
import { sampleUsers } from "./sample-users";

export const metadata: Metadata = { title: "Usuarios" };

export default function UsersPage() {
  return <UsersList users={sampleUsers} roles={roles} />;
}
