/* ============================================================
   CK-GASTOS · UI v2 (comportamiento)
   Prepara las tablas para que en el celular se vean como
   tarjetas ordenadas, usando el nombre de cada columna.
   ============================================================ */
(function () {
  "use strict";

  var scheduled = false;

  function labelTables() {
    var tables = document.querySelectorAll("table");
    for (var i = 0; i < tables.length; i++) {
      var table = tables[i];
      if (!table.tHead || !table.tHead.rows.length) continue;

      var bodyRows = table.tBodies.length ? table.tBodies[0].rows : [];
      // En el panel de administración el historial puede tener cientos de
      // eventos: ahí conviene una tabla compacta con desplazamiento, no una
      // tarjeta enorme por cada evento.
      if (/admin\.html/i.test(location.pathname) && bodyRows.length > 30) continue;

      var heads = [];
      var headCells = table.tHead.rows[0].cells;
      for (var h = 0; h < headCells.length; h++) {
        heads.push((headCells[h].innerText || "").replace(/\s+/g, " ").replace(/\s*[×✕]\s*$/, "").trim());
      }

      table.classList.add("ck-mobile");

      var rows = bodyRows;
      for (var r = 0; r < rows.length; r++) {
        var row = rows[r];
        var cells = row.cells;
        var offset = 0;
        var hasField = false;
        for (var c = 0; c < cells.length; c++) {
          var cell = cells[c];
          var label = "";

          if (cell.colSpan > 1) {
            label = "";
          } else {
            label = heads[offset] || "";
          }

          if (cell.getAttribute("data-ck-label") !== label) {
            cell.setAttribute("data-ck-label", label);
          }
          if (cell.querySelector("input, select, textarea")) hasField = true;
          offset += cell.colSpan || 1;
        }
        row.classList.add(hasField ? "ck-inputs" : "ck-values");
      }

      // El "Cuadro de Control de Gastos" tiene una primera columna con el
      // nombre del indicador: en el celular se muestra como lista ordenada
      // (indicador arriba y cada cuenta en su propia línea).
      try {
        if (table.tBodies.length && table.tBodies[0].rows.length) {
          var first = table.tBodies[0].rows[0].cells[0];
          if (first && /(^|\s)row-title(\s|$)/.test(first.className || "")) {
            table.classList.add("ck-list");
          }
        }
      } catch (e) {}
    }
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(function () {
      scheduled = false;
      try { labelTables(); } catch (e) {}
    }, 120);
  }

  function start() {
    schedule();
    try {
      var mo = new MutationObserver(schedule);
      mo.observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) {}
    window.addEventListener("resize", schedule);
    window.addEventListener("orientationchange", schedule);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
