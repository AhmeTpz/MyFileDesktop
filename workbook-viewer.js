const add = (tag, host, attributes = {}) => {
  const el = Object.assign(document.createElement(tag), attributes);
  host.append(el);
  return el;
};

function columnName(index) {
  let name = "";
  for (let i = index; i > 0; i = Math.floor((i - 1) / 26))
    name = String.fromCharCode(65 + ((i - 1) % 26)) + name;
  return name;
}

export async function mountWorkbook(host, entry, native) {
  const { token, sheets, rowCount, columnCount } = await native.openWorkbook(
    entry.id,
  );
  let selected = 0,
    firstRow = 1,
    firstColumn = 1,
    generation = 0,
    closed = false;
  const section = add("section", host, { className: "workbook-viewer" });
  const tabs = add("div", section, { className: "workbook-tabs" });
  tabs.dataset.userContent = "";
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "Çalışma sayfaları");
  const toolbar = add("div", section, { className: "workbook-toolbar" });
  const detail = add("div", section, { className: "workbook-detail" });
  const address = add("span", detail, { textContent: "—" });
  const value = add("input", detail, { readOnly: true });
  value.setAttribute("aria-label", "Hücre içeriği");
  const view = add("div", section, { className: "workbook-grid-view" });
  view.setAttribute("role", "tabpanel");
  const status = add("p", section, { className: "workbook-status" });
  status.setAttribute("role", "status");
  const button = (parent, title, action) => {
    const control = add("button", parent, {
      type: "button",
      textContent: title,
    });
    control.onclick = action;
    return control;
  };
  const input = (label) => {
    const wrapper = add("label", toolbar, { textContent: label + " " });
    return add("input", wrapper, { type: "number", min: "1", value: "1" });
  };
  const move = (row, column) => {
    const sheet = sheets[selected];
    firstRow = Math.min(sheet.rows, Math.max(1, row));
    firstColumn = Math.min(sheet.columns, Math.max(1, column));
    void draw();
  };
  const previousRows = button(toolbar, "↑ Satırlar", () =>
    move(firstRow - rowCount, firstColumn),
  );
  const nextRows = button(toolbar, "↓ Satırlar", () =>
    move(firstRow + rowCount, firstColumn),
  );
  const previousColumns = button(toolbar, "← Sütunlar", () =>
    move(firstRow, firstColumn - columnCount),
  );
  const nextColumns = button(toolbar, "Sütunlar →", () =>
    move(firstRow, firstColumn + columnCount),
  );
  const rowJump = input("Satıra git");
  const columnJump = input("Sütuna git");
  rowJump.onchange = () => move(Number(rowJump.value) || 1, firstColumn);
  columnJump.onchange = () => move(firstRow, Number(columnJump.value) || 1);
  const tabButtons = sheets.map(({ name }, index) => {
    const tab = button(tabs, name, () => {
      selected = index;
      move(1, 1);
    });
    tab.setAttribute("role", "tab");
    return tab;
  });

  async function draw() {
    const turn = ++generation;
    const sheet = sheets[selected],
      row = firstRow,
      column = firstColumn;
    for (const [index, tab] of tabButtons.entries())
      tab.setAttribute("aria-selected", String(index === selected));
    previousRows.disabled = row === 1;
    nextRows.disabled = row + rowCount > sheet.rows;
    previousColumns.disabled = column === 1;
    nextColumns.disabled = column + columnCount > sheet.columns;
    rowJump.max = sheet.rows;
    columnJump.max = sheet.columns;
    rowJump.value = row;
    columnJump.value = column;
    status.textContent = "Hücreler açılıyor…";
    try {
      const { columns, rows } = await native.readWorkbook(
        token,
        selected,
        row,
        column,
      );
      if (closed || turn !== generation) return;
      view.replaceChildren();
      view.scrollTo(0, 0);
      address.textContent = "—";
      value.value = "";
      if (!columns.length || !rows.length) {
        add("p", view, {
          textContent: "Bu aralıktaki satırlar veya sütunlar gizli.",
        });
      } else {
        const table = add("table", view);
        const colgroup = add("colgroup", table);
        add("col", colgroup).style.width = "54px";
        for (const item of columns)
          add("col", colgroup).style.width = item.width + "px";
        const head = add("tr", add("thead", table));
        add("th", head, { textContent: "№" });
        for (const item of columns)
          add("th", head, {
            textContent: columnName(item.index),
            scope: "col",
          });
        const body = add("tbody", table);
        for (const entry of rows) {
          const tr = add("tr", body);
          add("th", tr, { textContent: entry.index, scope: "row" });
          for (const [index, cell] of entry.cells.entries()) {
            const content = cell?.text || "";
            const td = add("td", tr, {
              textContent: content,
              title: cell?.note || content,
            });
            if (cell?.bold) td.style.fontWeight = "bold";
            if (cell?.foreground) td.style.color = cell.foreground;
            if (cell?.background) td.style.background = cell.background;
            if (cell?.align) td.style.textAlign = cell.align;
            td.onclick = () => {
              view
                .querySelector(".workbook-cell-selected")
                ?.classList.remove("workbook-cell-selected");
              td.classList.add("workbook-cell-selected");
              address.textContent =
                columnName(columns[index].index) + entry.index;
              value.value = cell?.note || content;
            };
          }
        }
      }
      status.textContent =
        `${sheet.name} · ${row}–${Math.min(row + rowCount - 1, sheet.rows)} / ${sheet.rows} satır · ` +
        `${columnName(column)}–${columnName(Math.min(column + columnCount - 1, sheet.columns))} sütun`;
    } catch (error) {
      if (!closed && turn === generation) {
        view.replaceChildren();
        status.textContent = error.message;
      }
    }
  }
  await draw();
  return () => {
    closed = true;
    void native.closeWorkbook(token).catch(() => {});
  };
}
