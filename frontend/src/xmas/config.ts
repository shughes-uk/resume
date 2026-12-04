// None of these are secrets: they all end up in the page's JavaScript anyway.
// Access control is the identity pool's email allowlist (terraform/xmas.tf).
export const REGION = "us-east-1";
// From `terraform output xmas_identity_pool_id`
export const IDENTITY_POOL_ID =
  "us-east-1:c46e7b76-20d0-4ab0-850c-cb73e41acb9f";
export const TABLE_NAME = "xmas-wishlist";
// Same as xmas_google_client_id in terraform/xmas.tf
export const GOOGLE_CLIENT_ID =
  "287264414908-va76iabup9hd367g22llhevd64qs2r5k.apps.googleusercontent.com";
/** The row Terraform writes the family into; the page reads it after sign-in */
export const MEMBERS_ID = "config:members";

/**
 * `aliases` are other spellings Google may put in the ID token's email claim
 * (Gmail ignores dots and case, but the claim keeps them). Terraform allows
 * every spelling; the page files everything under `email`.
 */
export type Member = { name: string; email: string; aliases: string[] };

/** Gmail treats dots, case and "+tags" in the local part as the same inbox */
const canonical = (email: string): string => {
  const [local, domain] = email.toLowerCase().split("@");
  if (domain === "gmail.com" || domain === "googlemail.com") {
    return `${local.split("+")[0].replace(/\./g, "")}@gmail.com`;
  }
  return `${local}@${domain}`;
};

export const findMember = (
  members: Member[],
  email: string,
): Member | undefined =>
  members.find((member) =>
    [member.email, ...member.aliases].some(
      (known) => canonical(known) === canonical(email),
    ),
  );
