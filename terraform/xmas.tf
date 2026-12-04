# Family Christmas wishlist at /xmas.html. There is no server: the page signs people in
# with Google, swaps the Google ID token for short-lived AWS credentials through a Cognito
# identity pool, and talks to DynamoDB directly.
#
# Only the family's emails (var.family) get credentials, and those credentials can only touch
# the one table below. The table's throughput cap bounds the bill even if one of those
# Google accounts is abused.

# The family's names and Google addresses. The repo is public, so they live outside it:
# local applies read family.auto.tfvars.json (gitignored) and CI reads the XMAS_FAMILY
# secret. `aliases` are other spellings Google may put in the ID token's email claim
# (Gmail ignores dots and case, but the claim keeps them, and the rules match exactly).
# Only @gmail.com and @googlemail.com addresses are safe here: for any other domain
# Google doesn't vouch for the email claim, so whoever registers a Google account with
# that address would get in.
variable "family" {
  type = list(object({
    name    = string
    email   = string
    aliases = optional(list(string), [])
  }))
  sensitive = true

  validation {
    condition = alltrue([
      for m in var.family : alltrue([
        for e in concat([m.email], m.aliases) : can(regex("@(gmail|googlemail)\\.com$", lower(e)))
      ])
    ])
    error_message = "Every family address must be @gmail.com or @googlemail.com."
  }
}

locals {
  # Made by hand in the Google Cloud console (Google has no API for OAuth clients).
  # Not a secret; frontend/src/xmas/config.ts has the same value.
  xmas_google_client_id = "287264414908-va76iabup9hd367g22llhevd64qs2r5k.apps.googleusercontent.com"
  xmas_emails = flatten([for m in var.family : concat([m.email], m.aliases)])
  # The page reads the member list from this row once signed in, so no address is in
  # the public JavaScript
  xmas_members_id = "config:members"
}

resource "aws_dynamodb_table" "xmas" {
  name                        = "xmas-wishlist"
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "id"
  deletion_protection_enabled = true

  attribute {
    name = "id"
    type = "S"
  }

  # Hard ceiling on request rate, so the worst case is a few dollars a month rather than
  # unbounded. Normal use is a handful of requests a day. Writes allow 5 units because
  # one write costs a unit per KB, and the longest gift the form allows is about 4 KB.
  on_demand_throughput {
    max_read_request_units  = 5
    max_write_request_units = 5
  }

  # The data is a few KB, so this costs nothing and undoes an accidental wipe
  point_in_time_recovery {
    enabled = true
  }
}

resource "aws_dynamodb_table_item" "xmas_members" {
  table_name = aws_dynamodb_table.xmas.name
  hash_key   = aws_dynamodb_table.xmas.hash_key
  item = jsonencode({
    id = { S = local.xmas_members_id }
    members = { L = [for m in var.family : { M = {
      name    = { S = m.name }
      email   = { S = m.email }
      aliases = { L = [for a in m.aliases : { S = a }] }
    } }] }
  })
}

resource "aws_cognito_identity_pool" "xmas" {
  identity_pool_name               = "xmas_wishlist"
  allow_unauthenticated_identities = false
  # Role mapping rules only apply in the enhanced flow
  allow_classic_flow = false

  supported_login_providers = {
    "accounts.google.com" = local.xmas_google_client_id
  }
}

data "aws_iam_policy_document" "xmas_assume" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = ["cognito-identity.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "cognito-identity.amazonaws.com:aud"
      values   = [aws_cognito_identity_pool.xmas.id]
    }
    condition {
      test     = "ForAnyValue:StringLike"
      variable = "cognito-identity.amazonaws.com:amr"
      values   = ["authenticated"]
    }
  }
}

resource "aws_iam_role" "xmas_family" {
  name               = "xmas-wishlist-family"
  assume_role_policy = data.aws_iam_policy_document.xmas_assume.json
}

data "aws_iam_policy_document" "xmas_family" {
  statement {
    actions = [
      "dynamodb:Scan",
      "dynamodb:PutItem",
      "dynamodb:UpdateItem",
      "dynamodb:DeleteItem",
    ]
    resources = [aws_dynamodb_table.xmas.arn]
  }
  # The member list is Terraform's to change, not the page's
  statement {
    effect    = "Deny"
    actions   = ["dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem"]
    resources = [aws_dynamodb_table.xmas.arn]
    condition {
      test     = "ForAnyValue:StringEquals"
      variable = "dynamodb:LeadingKeys"
      values   = [local.xmas_members_id]
    }
  }
}

resource "aws_iam_role_policy" "xmas_family" {
  name   = "xmas-wishlist-table"
  role   = aws_iam_role.xmas_family.id
  policy = data.aws_iam_policy_document.xmas_family.json
}

# The identity pool needs a default authenticated role, but the Deny resolution below
# means it is never handed out. It has no permissions in case that ever changes.
resource "aws_iam_role" "xmas_nobody" {
  name               = "xmas-wishlist-nobody"
  assume_role_policy = data.aws_iam_policy_document.xmas_assume.json
}

resource "aws_cognito_identity_pool_roles_attachment" "xmas" {
  identity_pool_id = aws_cognito_identity_pool.xmas.id

  roles = {
    authenticated = aws_iam_role.xmas_nobody.arn
  }

  # Anyone whose Google email isn't on the list gets no credentials at all
  role_mapping {
    identity_provider         = "accounts.google.com"
    type                      = "Rules"
    ambiguous_role_resolution = "Deny"

    # Iterates over positions, not the addresses themselves, which keeps every address
    # sensitive: plans show "(sensitive value)", and CI logs are public
    dynamic "mapping_rule" {
      for_each = range(nonsensitive(length(local.xmas_emails)))
      content {
        claim      = "email"
        match_type = "Equals"
        value      = local.xmas_emails[mapping_rule.value]
        role_arn   = aws_iam_role.xmas_family.arn
      }
    }
  }
}

output "xmas_identity_pool_id" {
  value = aws_cognito_identity_pool.xmas.id
}
