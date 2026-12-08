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

      var heads = [];
      var headCells = table.tHead.rows[0].cells;
      for (var h = 0; h < headCells.length; h++) {
        heads.push((headCells[h].innerText || "").replace(/\s+/g, " ").trim());
      }

      table.classList.add("ck-mobile");

      var rows = table.tBodies.length ? table.tBodies[0].rows : [];
      for (var r = 0; r < rows.length; r++) {
        var cells = rows[r].cells;
        var offset = 0;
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
          offset += cell.colSpan || 1;
        }
      }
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
