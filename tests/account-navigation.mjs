export async function openAccountGroup(page, name) {
    const sidebar = page.getByRole("complementary", { name: "Primary navigation" });
    const toggle = sidebar.getByRole("button", { name, exact: true });
    if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
    return sidebar.getByRole("group", { name, exact: true });
}

export async function openAccountPage(page, group, label) {
    const menu = await openAccountGroup(page, group);
    await menu.getByRole("button", { name: label, exact: true }).click();
}
