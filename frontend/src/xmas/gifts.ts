import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { fromCognitoIdentityPool } from "@aws-sdk/credential-provider-cognito-identity";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  paginateScan,
  PutCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import {
  findMember,
  IDENTITY_POOL_ID,
  MEMBERS_ID,
  REGION,
  TABLE_NAME,
  type Member,
} from "./config";
import type { Session } from "./google";

export type Gift = {
  id: string;
  /** Email of the person who wants it */
  wishedBy: string;
  /** What they'd like, in their own words: size, colour and so on */
  description: string;
  link?: string;
  createdAt: string;
  /** Email of whoever is buying it */
  boughtBy?: string;
};

export type NewGift = Pick<Gift, "description" | "link">;

export type Wishlists = {
  gifts: Gift[];
  members: Member[];
  /** The person's main address from the member list, whatever spelling Google sent */
  me: string;
};

export type GiftStore = ReturnType<typeof createGiftStore>;

/**
 * Reads and writes the wishlist table as the signed-in person. The conditions
 * only stop honest mistakes and races (two people buying the same thing); the
 * credentials allow any family member to change any row.
 */
export const createGiftStore = (session: Session) => {
  const client = DynamoDBDocumentClient.from(
    new DynamoDBClient({
      region: REGION,
      credentials: fromCognitoIdentityPool({
        identityPoolId: IDENTITY_POOL_ID,
        logins: { "accounts.google.com": session.token },
        clientConfig: { region: REGION },
      }),
    }),
    { marshallOptions: { removeUndefinedValues: true } },
  );

  // Set by the first list(); writes only happen after that
  let me = "";

  return {
    list: async (): Promise<Wishlists> => {
      const items: Record<string, unknown>[] = [];
      for await (const page of paginateScan(
        { client },
        { TableName: TABLE_NAME },
      )) {
        items.push(...(page.Items ?? []));
      }
      const config = items.find((item) => item.id === MEMBERS_ID) as
        { members: Member[] } | undefined;
      const members = config?.members ?? [];
      const member = findMember(members, session.email);
      if (!member) {
        throw new NotMemberError();
      }
      me = member.email;
      const gifts = (
        items.filter((item) => item.id !== MEMBERS_ID) as Gift[]
      ).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return { gifts, members, me };
    },

    add: async (gift: NewGift): Promise<Gift> => {
      const item: Gift = {
        ...gift,
        id: crypto.randomUUID(),
        wishedBy: me,
        createdAt: new Date().toISOString(),
      };
      await client.send(
        new PutCommand({
          TableName: TABLE_NAME,
          Item: item,
          ConditionExpression: "attribute_not_exists(id)",
        }),
      );
      return item;
    },

    remove: async (id: string): Promise<void> => {
      await client.send(
        new DeleteCommand({
          TableName: TABLE_NAME,
          Key: { id },
          ConditionExpression: "wishedBy = :me",
          ExpressionAttributeValues: { ":me": me },
        }),
      );
    },

    edit: async (id: string, gift: NewGift): Promise<Gift> => {
      const { Attributes } = await client.send(
        new UpdateCommand({
          TableName: TABLE_NAME,
          Key: { id },
          UpdateExpression: gift.link
            ? "SET #description = :description, #link = :link"
            : "SET #description = :description REMOVE #link",
          ConditionExpression: "wishedBy = :me",
          ExpressionAttributeNames: {
            "#description": "description",
            "#link": "link",
          },
          ExpressionAttributeValues: {
            ":me": me,
            ":description": gift.description,
            ...(gift.link ? { ":link": gift.link } : {}),
          },
          ReturnValues: "ALL_NEW",
        }),
      );
      return Attributes as Gift;
    },

    markBought: async (id: string): Promise<Gift> => {
      const { Attributes } = await client.send(
        new UpdateCommand({
          TableName: TABLE_NAME,
          Key: { id },
          UpdateExpression: "SET boughtBy = :me",
          ConditionExpression:
            "attribute_exists(id) AND attribute_not_exists(boughtBy) AND wishedBy <> :me",
          ExpressionAttributeValues: { ":me": me },
          ReturnValues: "ALL_NEW",
        }),
      );
      return Attributes as Gift;
    },

    unmarkBought: async (id: string): Promise<Gift> => {
      const { Attributes } = await client.send(
        new UpdateCommand({
          TableName: TABLE_NAME,
          Key: { id },
          UpdateExpression: "REMOVE boughtBy",
          ConditionExpression: "boughtBy = :me",
          ExpressionAttributeValues: { ":me": me },
          ReturnValues: "ALL_NEW",
        }),
      );
      return Attributes as Gift;
    },
  };
};

/** Signed in, but the address isn't in the member list */
class NotMemberError extends Error {
  name = "NotMemberError";
}

/**
 * Turns an error into something worth showing a person. `conflict` is what a
 * failed condition means for this write (someone else got there first).
 */
export const describeError = (
  error: unknown,
  conflict = "Someone else already claimed this.",
): string => {
  if (error instanceof Error) {
    if (error.name === "ConditionalCheckFailedException") {
      return conflict;
    }
    if (
      error.name === "NotMemberError" ||
      error.name === "NotAuthorizedException" ||
      error.name === "AccessDeniedException"
    ) {
      return "This Google account isn't set up for the wishlists yet. Ask Samantha to add it.";
    }
    if (
      error.name === "ProvisionedThroughputExceededException" ||
      error.name === "ThrottlingException"
    ) {
      return "Too many requests. Try again.";
    }
    return error.message;
  }
  return String(error);
};
