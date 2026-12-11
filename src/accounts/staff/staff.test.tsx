import type { Ingredient, IngredientGroup, Me, Person, StaffEvent } from "@dominos/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addDays, fromInputs, todayInput } from "../dates";
import { anna, fail, fakeApi, ok, renderAccounts } from "../test/fakeApi";

afterEach(() => {
  vi.unstubAllGlobals();
});

const baker: Me = {
  ...anna,
  id: "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed",
  name: "The Baker",
  email: "baker@example.com",
  role: "staff",
};

const meat: IngredientGroup = {
  id: "6ec0bd7f-11c0-43da-975e-2a8ad9ebae0b",
  name: { en: "Meat", sv: "Kött" },
  sort: 0,
};
const ham: Ingredient = {
  id: "c56a4180-65aa-42ec-a945-5fd21dec0538",
  groupId: meat.id,
  name: { en: "Ham", sv: "Skinka" },
  emoji: "🍖",
  sort: 0,
  archived: false,
};
const bacon: Ingredient = {
  ...ham,
  id: "9c858901-8a57-4791-81fe-4c455b099bc9",
  name: { en: "Bacon", sv: "Bacon" },
  sort: 1,
};

const friday: StaffEvent = {
  id: "16fd2706-8baf-433b-82eb-8c7fada847da",
  name: { en: "Friday Pizza Night", sv: "Fredagspizza" },
  startsAt: "2099-11-06T17:30:00.000Z",
  location: { en: "At the Kurelids'", sv: "Hos Kurelids" },
  ordersCloseAt: "2099-11-04T19:00:00.000Z",
  maxToppings: 6,
  note: null,
  askMakeOwn: true,
  askSmallerThicker: false,
  status: "draft",
  phase: "draft",
  ingredientIds: [ham.id],
  guests: { invited: 0, declined: 0, ordered: 0 },
};

const staffApi = (routes: Parameters<typeof fakeApi>[0] = {}) =>
  fakeApi({
    "GET /api/me": ok(baker),
    "GET /api/staff/ingredient-groups": ok([meat]),
    "GET /api/staff/ingredients": ok([ham, bacon]),
    ...routes,
  });

const heading = (name: RegExp | string) => screen.findByRole("heading", { level: 1, name });

describe("the staff console", () => {
  it("is closed to customers", async () => {
    fakeApi({ "GET /api/me": ok(anna) });
    renderAccounts("/staff/events");
    expect(await heading(/pizza events/i)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /staff console/i })).not.toBeInTheDocument();
  });

  it("is linked from a staff member's home screen", async () => {
    staffApi({ "GET /api/staff/events": ok([]) });
    renderAccounts("/");
    await userEvent.setup().click(await screen.findByRole("link", { name: "Staff console" }));
    expect(await heading("Events")).toBeInTheDocument();
    expect(screen.getByText(/no events planned/i)).toBeInTheDocument();
  });
});

describe("the events list", () => {
  it("shows upcoming events with their status, and past ones on request", async () => {
    const open = { ...friday, id: "a1", status: "published", phase: "open" } as const;
    const past = {
      ...friday,
      id: "a2",
      name: { en: "Midsummer pizza", sv: "Midsommarpizza" },
      status: "published",
      phase: "past",
    } as const;
    staffApi({
      "GET /api/staff/events": ok([
        open,
        { ...friday, name: { en: "Advent pizza", sv: "Adventspizza" } },
        past,
      ]),
    });
    renderAccounts("/staff/events");

    const table = await screen.findByRole("table");
    expect(within(table).getByRole("link", { name: "Friday Pizza Night" })).toBeInTheDocument();
    expect(within(table).getByText("Draft")).toBeInTheDocument();
    expect(within(table).getByText("Orders open")).toBeInTheDocument();
    expect(within(table).queryByText("Midsummer pizza")).not.toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole("radio", { name: "Past" }));
    expect(within(screen.getByRole("table")).getByText("Midsummer pizza")).toBeInTheDocument();
  });
});

describe("the event editor", () => {
  it("creates a draft with local times and the in-stock menu", async () => {
    const calls = staffApi({
      "POST /api/staff/events": ok(friday),
      [`GET /api/staff/events/${friday.id}`]: ok(friday),
    });
    renderAccounts("/staff/events/new");
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText("Name · English"), "Friday Pizza Night");
    await user.type(screen.getByLabelText("Name · Svenska"), "Fredagspizza");
    await user.type(screen.getByLabelText("Date"), "2026-11-06");
    await user.clear(screen.getByLabelText("Starts"));
    await user.type(screen.getByLabelText("Starts"), "18:30");
    await user.type(screen.getByLabelText("Where · English"), "At the Kurelids'");
    await user.type(screen.getByLabelText("Where · Svenska"), "Hos Kurelids");
    await user.type(screen.getByLabelText("Orders close on"), "2026-11-04");
    await user.type(screen.getByLabelText("Max toppings"), "6");
    // Everything starts ticked; what is not in stock gets unticked here.
    expect(screen.getByRole("checkbox", { name: /ham/i })).toBeChecked();
    await user.click(screen.getByRole("checkbox", { name: /bacon/i }));
    await user.click(screen.getByRole("button", { name: "Create draft" }));

    expect(await heading("Friday Pizza Night")).toBeInTheDocument();
    const created = calls.find((c) => c.method === "POST");
    expect(created?.body).toEqual({
      name: { en: "Friday Pizza Night", sv: "Fredagspizza" },
      startsAt: "2026-11-06T17:30:00.000Z",
      location: { en: "At the Kurelids'", sv: "Hos Kurelids" },
      ordersCloseAt: "2026-11-04T19:00:00.000Z",
      maxToppings: 6,
      note: null,
      askMakeOwn: true,
      askSmallerThicker: true,
      ingredientIds: [ham.id],
    });
  });

  it("asks before deleting a draft", async () => {
    const calls = staffApi({
      [`GET /api/staff/events/${friday.id}`]: ok(friday),
      [`DELETE /api/staff/events/${friday.id}`]: ok(),
      "GET /api/staff/events": ok([]),
    });
    renderAccounts(`/staff/events/${friday.id}`);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Delete draft" }));
    const dialog = screen.getByRole("alertdialog");
    // Focus starts on Keep, and Tab stays inside the dialog.
    expect(within(dialog).getByRole("button", { name: "Keep it" })).toHaveFocus();
    await user.tab();
    expect(within(dialog).getByRole("button", { name: "Yes, delete it" })).toHaveFocus();
    await user.click(within(dialog).getByRole("button", { name: "Keep it" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Delete draft" }));
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Yes, delete it" }),
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Events" })).toBeInTheDocument();
    expect(calls.some((c) => c.method === "DELETE")).toBe(true);
  });

  it("starts a new event from an earlier one, moved to today", async () => {
    const earlier: StaffEvent = {
      ...friday,
      id: "d0a6f1c2-5b7e-4a55-9d0e-3f1c2b7a9e11",
      name: { en: "Midsummer pizza", sv: "Midsommarpizza" },
      startsAt: fromInputs("2020-06-19", "18:30"),
      location: { en: "The garden", sv: "Trädgården" },
      ordersCloseAt: fromInputs("2020-06-17", "20:00"),
      maxToppings: 4,
      note: { en: "Bring a drink", sv: "Ta med dryck" },
      askSmallerThicker: true,
      status: "published",
      phase: "past",
      ingredientIds: [bacon.id],
    };
    const today = todayInput();
    const calls = staffApi({
      "GET /api/staff/events": ok([earlier]),
      "POST /api/staff/events": ok(friday),
      [`GET /api/staff/events/${friday.id}`]: ok(friday),
    });
    renderAccounts("/staff/events/new");
    const user = userEvent.setup();

    await user.selectOptions(
      await screen.findByLabelText("Start from an earlier event"),
      earlier.id,
    );
    expect(screen.getByLabelText("Name · English")).toHaveValue("Midsummer pizza");
    expect(screen.getByLabelText("Date")).toHaveValue(today);
    expect(screen.getByLabelText("Starts")).toHaveValue("18:30");
    expect(screen.getByLabelText("Max toppings")).toHaveValue(4);
    expect(screen.getByRole("checkbox", { name: /bacon/i })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /ham/i })).not.toBeChecked();

    await user.click(screen.getByRole("button", { name: "Create draft" }));
    await heading("Friday Pizza Night");
    const created = calls.find((c) => c.method === "POST");
    expect(created?.body).toEqual({
      name: { en: "Midsummer pizza", sv: "Midsommarpizza" },
      startsAt: fromInputs(today, "18:30"),
      location: { en: "The garden", sv: "Trädgården" },
      // Orders closed two days before the party; that stays two days before.
      ordersCloseAt: fromInputs(addDays(today, -2), "20:00"),
      maxToppings: 4,
      note: { en: "Bring a drink", sv: "Ta med dryck" },
      askMakeOwn: true,
      askSmallerThicker: true,
      ingredientIds: [bacon.id],
    });
  });

  it("refuses orders closing after the event starts", async () => {
    const calls = staffApi({ [`GET /api/staff/events/${friday.id}`]: ok(friday) });
    renderAccounts(`/staff/events/${friday.id}`);
    const user = userEvent.setup();
    const closeDate = await screen.findByLabelText("Orders close on");
    await user.clear(closeDate);
    await user.type(closeDate, "2099-11-07");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/orders must close before/i);
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("wants the note in both languages or neither", async () => {
    staffApi({ [`GET /api/staff/events/${friday.id}`]: ok(friday) });
    renderAccounts(`/staff/events/${friday.id}`);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/note to guests · english/i), "Bring a drink");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/both languages/i);
  });

  it("saves changed details and the menu, then publishes", async () => {
    const withBacon = {
      ...friday,
      location: { en: "In the garden", sv: "I trädgården" },
      ingredientIds: [ham.id, bacon.id],
    };
    const calls = staffApi({
      [`GET /api/staff/events/${friday.id}`]: ok(friday),
      [`PATCH /api/staff/events/${friday.id}`]: ok({
        ...friday,
        location: { en: "In the garden", sv: "I trädgården" },
      }),
      [`PUT /api/staff/events/${friday.id}/menu`]: ok(withBacon),
      [`POST /api/staff/events/${friday.id}/publish`]: ok({
        ...withBacon,
        status: "published",
        phase: "open",
      }),
      "GET /api/staff/events": ok([]),
    });
    renderAccounts(`/staff/events/${friday.id}`);
    const user = userEvent.setup();

    const where = await screen.findByLabelText("Where · English");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    await user.clear(where);
    await user.type(where, "In the garden");
    await user.clear(screen.getByLabelText("Where · Svenska"));
    await user.type(screen.getByLabelText("Where · Svenska"), "I trädgården");
    await user.click(screen.getByRole("checkbox", { name: /bacon/i }));
    // Publishing waits for the changes to be saved.
    expect(screen.getByRole("button", { name: "Publish" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Saved");
    expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({
      location: { en: "In the garden", sv: "I trädgården" },
    });
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
      ingredientIds: [ham.id, bacon.id],
    });

    await user.click(screen.getByRole("button", { name: "Publish" }));
    expect(await screen.findByText("Orders open")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Publish" })).not.toBeInTheDocument();
  });

  it("asks before cancelling an event", async () => {
    const calls = staffApi({
      [`GET /api/staff/events/${friday.id}`]: ok(friday),
      [`POST /api/staff/events/${friday.id}/cancel`]: ok({
        ...friday,
        status: "cancelled",
        phase: "cancelled",
      }),
      "GET /api/staff/events": ok([]),
    });
    renderAccounts(`/staff/events/${friday.id}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Cancel event" }));
    await user.click(screen.getByRole("button", { name: "Keep it" }));
    expect(calls.some((c) => c.path.endsWith("/cancel"))).toBe(false);

    await user.click(screen.getByRole("button", { name: "Cancel event" }));
    await user.click(screen.getByRole("button", { name: "Yes, cancel it" }));
    expect(await screen.findByText(/can no longer be changed/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Where · English")).toBeDisabled();
  });
});

describe("the ingredients page", () => {
  it("adds an ingredient with an emoji", async () => {
    const calls = staffApi({
      "POST /api/staff/ingredients": ok({
        ...ham,
        id: "m",
        name: { en: "Mushrooms", sv: "Svamp" },
      }),
    });
    renderAccounts("/staff/ingredients");
    const user = userEvent.setup();
    const emoji = await screen.findByLabelText("Emoji");
    const form = within(emoji.closest("form")!);
    await user.type(emoji, "🍄");
    await user.type(form.getByLabelText("Name · English"), "Mushrooms");
    await user.type(form.getByLabelText("Name · Svenska"), "Svamp");
    await user.click(screen.getByRole("button", { name: "Add ingredient" }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toEqual({
        groupId: meat.id,
        name: { en: "Mushrooms", sv: "Svamp" },
        emoji: "🍄",
      }),
    );
  });

  it("asks before deleting a group, and keeps it on Keep", async () => {
    const calls = staffApi({});
    renderAccounts("/staff/ingredients");
    const groups = await screen.findByRole("region", { name: "Groups" });
    const user = userEvent.setup();

    await user.click(within(groups).getByRole("button", { name: "Delete" }));
    const dialog = within(groups).getByRole("alertdialog");
    expect(within(dialog).getByRole("heading", { name: "Delete the group Meat?" })).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Keep it" }));

    expect(within(groups).queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("explains why a group with ingredients cannot be deleted", async () => {
    staffApi({ [`DELETE /api/staff/ingredient-groups/${meat.id}`]: fail(409, "conflict") });
    renderAccounts("/staff/ingredients");
    const groups = await screen.findByRole("region", { name: "Groups" });
    const user = userEvent.setup();
    await user.click(within(groups).getByRole("button", { name: "Delete" }));
    await user.click(within(groups).getByRole("button", { name: "Yes, delete it" }));
    expect(await within(groups).findByRole("alert")).toHaveTextContent(/move or archive/i);
  });
});

describe("the people page", () => {
  const me: Person = { ...baker, status: "active" };
  const maja: Person = {
    id: "f47ac10b-58cc-4372-a567-0e02b2c3d479",
    email: "maja@example.com",
    name: "Maja Lind",
    role: "customer",
    language: "sv",
    status: "invited",
  };

  it("invites someone and confirms it", async () => {
    const calls = staffApi({
      "GET /api/staff/people": ok([me]),
      "POST /api/staff/people": { status: 201, body: maja },
    });
    renderAccounts("/staff/people");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Name"), "Maja Lind");
    await user.type(screen.getByLabelText("Email"), "maja@example.com");
    await user.click(screen.getByRole("button", { name: "Send invitation" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Invitation sent to maja@example.com.",
    );
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      name: "Maja Lind",
      email: "maja@example.com",
      role: "customer",
      language: "sv",
    });
  });

  it("says when the person already has an account", async () => {
    staffApi({
      "GET /api/staff/people": ok([me]),
      "POST /api/staff/people": fail(409, "conflict"),
    });
    renderAccounts("/staff/people");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Name"), "Maja Lind");
    await user.type(screen.getByLabelText("Email"), "maja@example.com");
    await user.click(screen.getByRole("button", { name: "Send invitation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "maja@example.com already has an account.",
    );
  });

  it("explains that the last staff member cannot step down", async () => {
    staffApi({
      "GET /api/staff/people": ok([me, maja]),
      [`PATCH /api/staff/people/${me.id}`]: fail(409, "conflict"),
    });
    renderAccounts("/staff/people");
    const role = await screen.findByRole("combobox", { name: "Role for The Baker" });
    await userEvent.setup().selectOptions(role, "customer");
    const row = role.closest("tr")!;
    expect(await within(row).findByRole("alert")).toHaveTextContent(/at least one staff member/i);
  });

  it("offers to resend only invitations not yet accepted", async () => {
    staffApi({ "GET /api/staff/people": ok([me, maja]) });
    renderAccounts("/staff/people");
    const majaRow = (await screen.findByText("maja@example.com")).closest("tr")!;
    const meRow = screen.getByText("baker@example.com").closest("tr")!;
    expect(within(majaRow).getByRole("button", { name: "Resend invite" })).toBeInTheDocument();
    expect(within(meRow).queryByRole("button", { name: "Resend invite" })).not.toBeInTheDocument();
    expect(within(meRow).getByText(/you/)).toBeInTheDocument();
  });
});
