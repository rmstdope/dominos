import {
  createSavedPizzaSchema,
  updateSavedPizzaSchema,
  type SavedPizza,
  type SharedPizza,
  type Toppings,
} from "@dominos/shared";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { Hono } from "hono";
import type { Db } from "../db/client.ts";
import { definedOnly, isEmpty } from "../db/util.ts";
import {
  ingredientGroups,
  ingredients,
  savedPizzas,
  savedPizzaToppings,
  users,
} from "../db/schema.ts";
import type { AppDeps, AppEnv } from "../http/env.ts";
import { ApiHttpError, readJson } from "../http/errors.ts";
import { idParam, notFound } from "../http/params.ts";
import { currentUser } from "../http/session.ts";
import { toIngredientGroup } from "./staff/ingredients.ts";

/** The toppings of each pizza in menu order, archived ones left out. */
async function toppingsOf(
  db: Db,
  pizzaIds: string[],
): Promise<Map<string, SavedPizza["ingredients"]>> {
  const byPizza = new Map<string, SavedPizza["ingredients"]>();
  if (pizzaIds.length === 0) return byPizza;
  const rows = await db
    .select({
      pizzaId: savedPizzaToppings.pizzaId,
      id: ingredients.id,
      en: ingredients.nameEn,
      sv: ingredients.nameSv,
    })
    .from(savedPizzaToppings)
    .innerJoin(ingredients, eq(ingredients.id, savedPizzaToppings.ingredientId))
    .innerJoin(ingredientGroups, eq(ingredientGroups.id, ingredients.groupId))
    .where(and(inArray(savedPizzaToppings.pizzaId, pizzaIds), isNull(ingredients.archivedAt)))
    .orderBy(asc(ingredientGroups.sort), asc(ingredients.sort), asc(ingredients.createdAt));
  for (const row of rows) {
    const list = byPizza.get(row.pizzaId) ?? [];
    list.push({ id: row.id, name: { en: row.en, sv: row.sv } });
    byPizza.set(row.pizzaId, list);
  }
  return byPizza;
}

/** A person's saved pizzas, oldest first, toppings in menu order, archived toppings left out. */
async function pizzasOf(db: Db, userId: string, id?: string): Promise<SavedPizza[]> {
  const rows = await db
    .select()
    .from(savedPizzas)
    .where(and(eq(savedPizzas.userId, userId), id ? eq(savedPizzas.id, id) : undefined))
    .orderBy(asc(savedPizzas.createdAt));
  const toppings = await toppingsOf(
    db,
    rows.map((r) => r.id),
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    favourite: r.favourite,
    ingredients: toppings.get(r.id) ?? [],
  }));
}

/** Everyone's saved pizzas, oldest first, each with the name of who made it. */
async function sharedPizzasOf(db: Db, viewerId: string): Promise<SharedPizza[]> {
  const rows = await db
    .select({
      id: savedPizzas.id,
      name: savedPizzas.name,
      createdBy: users.name,
      userId: savedPizzas.userId,
    })
    .from(savedPizzas)
    .innerJoin(users, eq(users.id, savedPizzas.userId))
    .orderBy(asc(savedPizzas.createdAt));
  const toppings = await toppingsOf(
    db,
    rows.map((r) => r.id),
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    createdBy: r.createdBy,
    mine: r.userId === viewerId,
    ingredients: toppings.get(r.id) ?? [],
  }));
}

/** The toppings as given, without repeats, once it is known they are all still in the pantry. */
async function requireToppings(db: Db, given: string[]): Promise<string[]> {
  const ids = [...new Set(given)];
  if (ids.length === 0) return ids;
  const found = await db
    .select({ id: ingredients.id })
    .from(ingredients)
    .where(and(inArray(ingredients.id, ids), isNull(ingredients.archivedAt)));
  if (found.length !== ids.length) {
    throw new ApiHttpError(400, "validation_failed", "Unknown topping on the pizza.");
  }
  return ids;
}

async function replaceToppings(tx: Db, pizzaId: string, ids: string[]) {
  await tx.delete(savedPizzaToppings).where(eq(savedPizzaToppings.pizzaId, pizzaId));
  if (ids.length) {
    await tx
      .insert(savedPizzaToppings)
      .values(ids.map((ingredientId) => ({ pizzaId, ingredientId })));
  }
}

async function clearFavourite(tx: Db, userId: string) {
  await tx
    .update(savedPizzas)
    .set({ favourite: false })
    .where(and(eq(savedPizzas.userId, userId), eq(savedPizzas.favourite, true)));
}

/** A person's own saved pizzas. Mounted behind sign-in; nobody else's can be seen or changed. */
export function pizzaRoutes(deps: AppDeps) {
  const { db } = deps;
  const routes = new Hono<AppEnv>();

  routes.get("/", async (c) => c.json(await pizzasOf(db, currentUser(c).id)));

  /** Everyone's saved pizzas, for starting an order from any of them. */
  routes.get("/shared", async (c) => c.json(await sharedPizzasOf(db, currentUser(c).id)));

  /** Everything a pizza can be made of, whichever event it ends up being ordered for. */
  routes.get("/toppings", async (c) => {
    const [groups, items] = await Promise.all([
      db
        .select()
        .from(ingredientGroups)
        .orderBy(asc(ingredientGroups.sort), asc(ingredientGroups.createdAt)),
      db
        .select()
        .from(ingredients)
        .where(isNull(ingredients.archivedAt))
        .orderBy(asc(ingredients.sort), asc(ingredients.createdAt)),
    ]);
    const body: Toppings = {
      groups: groups.map(toIngredientGroup),
      items: items.map((i) => ({
        id: i.id,
        groupId: i.groupId,
        name: { en: i.nameEn, sv: i.nameSv },
        emoji: i.emoji,
      })),
    };
    return c.json(body);
  });

  routes.post("/", async (c) => {
    const user = currentUser(c);
    const { name, ingredientIds, favourite } = await readJson(c, createSavedPizzaSchema);
    const ids = await requireToppings(db, ingredientIds);
    const id = await db.transaction(async (tx) => {
      if (favourite) await clearFavourite(tx, user.id);
      const [pizza] = await tx
        .insert(savedPizzas)
        .values({ userId: user.id, name, favourite })
        .returning({ id: savedPizzas.id });
      await replaceToppings(tx, pizza!.id, ids);
      return pizza!.id;
    });
    const [created] = await pizzasOf(db, user.id, id);
    return c.json(created!, 201);
  });

  routes.patch("/:id", async (c) => {
    const user = currentUser(c);
    const id = idParam(c);
    const { name, ingredientIds, favourite } = await readJson(c, updateSavedPizzaSchema);
    if ((await pizzasOf(db, user.id, id)).length === 0) throw notFound("That pizza");
    const ids = ingredientIds && (await requireToppings(db, ingredientIds));
    await db.transaction(async (tx) => {
      if (favourite) await clearFavourite(tx, user.id);
      const changes = definedOnly({ name, favourite });
      if (!isEmpty(changes)) {
        await tx.update(savedPizzas).set(changes).where(eq(savedPizzas.id, id));
      }
      if (ids) await replaceToppings(tx, id, ids);
    });
    const [updated] = await pizzasOf(db, user.id, id);
    return c.json(updated!);
  });

  routes.delete("/:id", async (c) => {
    const deleted = await db
      .delete(savedPizzas)
      .where(and(eq(savedPizzas.id, idParam(c)), eq(savedPizzas.userId, currentUser(c).id)))
      .returning({ id: savedPizzas.id });
    if (!deleted.length) throw notFound("That pizza");
    return c.body(null, 204);
  });

  return routes;
}
