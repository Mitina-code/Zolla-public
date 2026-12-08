const stores = [
  { name: "Новосибирск", days: 7, area: 680, rate: 3.5, availability: 0.66, onHand: 12, inbound: 8, cold: 0.30 },
  { name: "Красноярск", days: 8, area: 560, rate: 2.8, availability: 0.73, onHand: 15, inbound: 6, cold: 0.23 },
  { name: "Омск", days: 6, area: 440, rate: 2.2, availability: 0.85, onHand: 14, inbound: 6, cold: 0.18 },
  { name: "Москва", days: 2, area: 940, rate: 3.3, availability: 0.97, onHand: 34, inbound: 5, cold: 0 },
  { name: "Тула", days: 3, area: 390, rate: 1.7, availability: 1, onHand: 16, inbound: 3, cold: 0 },
];

const products = { jacket: 1, parka: 0.74 };
const secondDate = "2025-10-13";
const sum = (values) => values.reduce((total, value) => total + value, 0);
const formatDate = (date, offset) => {
  const value = new Date(date + "T00:00:00Z");
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toLocaleDateString("ru-RU", { timeZone: "UTC" });
};

function distribute(rows, capacity, score, cap) {
  const result = rows.map(() => 0);
  let remaining = Math.min(capacity, sum(rows.map(cap)));
  while (remaining > 0) {
    let best = -1;
    let bestScore = -Infinity;
    rows.forEach((row, index) => {
      if (result[index] >= cap(row)) return;
      const priority = score(row, result[index]);
      if (priority > bestScore) {
        best = index;
        bestScore = priority;
      }
    });
    result[best] += 1;
    remaining -= 1;
  }
  return result;
}

export function calculate({ flow, product, date, stock, weather, coverage = 7 }) {
  const initial = flow === "initial";
  const later = date === secondDate;
  const rows = stores.map((store, index) => {
    const factor = products[product] * (later ? 1.08 : 1);
    const availability = initial ? 1 : store.availability;
    const signal = initial ? store.rate * factor * 0.9 : store.rate * factor;
    const rate = signal / availability;
    const uplift = weather ? store.cold * (later ? 0.65 : 1) : 0;
    const arrivalRate = rate * (1 + uplift);
    const demand = Math.round(arrivalRate * coverage);
    const onHand = initial ? 0 : Math.round(store.onHand * factor) + (later ? (index < 3 ? 5 : 2) : 0);
    const inbound = initial ? 0 : Math.round(store.inbound * products[product]);
    // Synthetic receipts arrive at the midpoint. Demand before that receipt cannot consume its stock.
    const inboundDay = Math.ceil(store.days / 2);
    const beforeInbound = Math.max(0, onHand - Math.ceil(rate * inboundDay));
    const atArrival = initial ? 0 : Math.max(0, beforeInbound + inbound - Math.ceil(rate * (store.days - inboundDay)));
    const openingMinimum = initial ? (store.area > 600 ? 8 : 5) : 0;
    const need = Math.max(0, demand - atArrival, openingMinimum);
    return { ...store, arrival: formatDate(date, store.days), demand, onHand, inbound, inboundDay, atArrival, availability, rate, uplift, openingMinimum, need, baselineWeight: store.area * signal };
  });

  // Synthetic comparison: prioritise by area and historical sales / analogue signal.
  // Both methods see the same DC cap; the baseline does not rank by weather or projected need.
  const baseline = distribute(rows, stock, (row, sent) => row.baselineWeight / (sent + 1), () => stock);
  const minima = distribute(rows, stock, (row, sent) => (row.demand + 1) / (sent + 1), row => row.openingMinimum);
  const additional = distribute(rows, stock - sum(minima), (row, sent) => row.demand / (row.atArrival + minima[rows.indexOf(row)] + sent + 1),
    row => row.need - minima[rows.indexOf(row)]);
  return rows.map((row, index) => ({ ...row, baseline: baseline[index], recommendation: minima[index] + additional[index] }));
}

if (typeof document !== "undefined") {
  const byId = (id) => document.getElementById(id);
  const controls = byId("controls");
  const approve = byId("approve");
  const download = byId("export");
  const card = byId("card");
  let plan;
  let committed;

  function status(text, error = false) {
    byId("status").textContent = text;
    byId("status").classList.toggle("error", error);
  }

  function invalidate(text, recalculate = false) {
    committed = undefined;
    download.disabled = true;
    approve.disabled = recalculate;
    status(text);
  }

  function render() {
    const options = {
      flow: byId("flow").value, product: byId("product").value,
      date: byId("date").value, stock: byId("stock").valueAsNumber, weather: byId("weather").checked,
      coverage: byId("coverage").valueAsNumber,
    };
    const rows = calculate(options);
    plan = { ...options, rows };
    invalidate("");
    byId("demand-heading").textContent = "Спрос за " + options.coverage + " дн.";
    const uncovered = (key) => sum(rows.map(row => Math.max(0, row.demand - row.atArrival - row[key])));
    const allocated = sum(rows.map(row => row.recommendation));
    byId("method").textContent = options.flow === "initial"
      ? "Первичная партия: спрос оценён по аналогу, затем учтён минимум стартовой выкладки."
      : "Пополнение: история скорректирована на доступность товара, затем учтены остаток и поставки в пути.";
    byId("summary").innerHTML = [
      ["Рекомендовано, шт.", allocated],
      ["Остаток на складе, шт.", options.stock - allocated],
      ["Не покрыто базовым планом, шт.", uncovered("baseline")],
      ["Не покрыто рекомендацией, шт.", uncovered("recommendation")],
    ].map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join("");
    byId("rows").innerHTML = rows.map((row, index) => `<tr>
      <td><button type="button" class="details" data-index="${index}">${row.name}</button></td>
      <td>${row.arrival}</td><td>${row.demand}</td><td>${row.atArrival}</td><td>${row.need}</td>
      <td>${row.baseline}</td><td>${row.recommendation}</td>
      <td><input class="qty" type="number" min="0" max="${row.need}" step="1" value="${row.recommendation}" aria-label="Утвердить для магазина ${row.name}" required></td>
    </tr>`).join("");
  }

  controls.addEventListener("input", () => invalidate("Параметры изменились. Пересчитайте план.", true));
  controls.addEventListener("submit", (event) => {
    event.preventDefault();
    render();
  });
  byId("rows").addEventListener("input", () => {
    if (!approve.disabled) invalidate("Объёмы изменены. Утвердите план повторно.");
  });
  byId("rows").addEventListener("click", (event) => {
    const button = event.target.closest("button.details");
    if (!button) return;
    const row = plan.rows[Number(button.dataset.index)];
    byId("card-title").textContent = row.name;
    byId("card-body").innerHTML = `
      <p>Доставка: <strong>${row.days} дн.</strong> · прибытие: <strong>${row.arrival}</strong>.</p>
      <p>Спрос без поправки на погоду: <strong>${row.rate.toFixed(1)} шт. в день</strong>.
      Поправка на похолодание: <strong>${Math.round(row.uplift * 100)}%</strong>.
      Спрос за выбранный период после прибытия: <strong>${row.demand} шт.</strong></p>
      <p>${plan.flow === "initial" ? `Оценка по аналогу. Минимум стартовой выкладки: <strong>${row.openingMinimum} шт.</strong>`
        : `Товар был доступен <strong>${Math.round(row.availability * 100)}%</strong> периода.
        Сейчас ${row.onHand} шт. в магазине, ${row.inbound} шт. приедут через ${row.inboundDay} дн.
        Оценка остатка к приходу: <strong>${row.atArrival} шт.</strong>`}</p>
      <p>Потребность: <strong>${row.need} шт.</strong>, рекомендовано: <strong>${row.recommendation} шт.</strong>
      ${row.recommendation < row.need ? "Часть потребности осталась непокрытой из-за ограничения склада." : ""}</p>`;
    card.showModal();
  });
  approve.addEventListener("click", () => {
    const fields = [...document.querySelectorAll(".qty")];
    const invalid = fields.find((field) => !field.validity.valid);
    if (invalid) {
      invalid.reportValidity();
      return;
    }
    const units = fields.map((field) => field.valueAsNumber);
    if (sum(units) > plan.stock) {
      status(`Превышен остаток склада на ${sum(units) - plan.stock} шт.`, true);
      return;
    }
    committed = units;
    download.disabled = false;
    status(`Утверждено ${sum(units)} шт. Можно скачать CSV.`);
  });
  download.addEventListener("click", () => {
    if (!committed) return;
    const header = "Дата решения;Поток;Артикул;Магазин;Прибытие;Дней покрытия;Прогноз спроса;Рекомендовано;Утверждено";
    const entries = plan.rows.map((row, index) => [plan.date,
      plan.flow === "initial" ? "Первичное распределение" : "Пополнение из сезонного запаса",
      plan.product === "jacket" ? "W-104" : "W-218",
      row.name, row.arrival, plan.coverage, row.demand, row.recommendation, committed[index]].join(";"));
    const blob = new Blob(["\uFEFF", [header, ...entries].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `zolla-${plan.flow}-${plan.date}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  render();
}
