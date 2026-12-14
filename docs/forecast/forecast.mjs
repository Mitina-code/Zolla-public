const stores = [
  { name: "Новосибирск", days: 7, area: 680, rate: 3.5, onHand: 12, inbound: 8, cold: 0.30 },
  { name: "Красноярск", days: 8, area: 560, rate: 2.8, onHand: 15, inbound: 6, cold: 0.23 },
  { name: "Омск", days: 6, area: 440, rate: 2.2, onHand: 14, inbound: 6, cold: 0.18 },
  { name: "Москва", days: 2, area: 940, rate: 3.3, onHand: 34, inbound: 5, cold: 0 },
  { name: "Тула", days: 3, area: 390, rate: 1.7, onHand: 16, inbound: 3, cold: 0 },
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

function dailyDemand(rate, day) {
  return Math.round(rate * (day + 1)) - Math.round(rate * day);
}

function simulateWindow(timeline, startingStock) {
  let stock = startingStock;
  let lost = 0;
  for (const day of timeline) {
    stock += day.receipt;
    lost += Math.max(0, day.demand - stock);
    stock = Math.max(0, stock - day.demand);
  }
  return lost;
}

export function calculate({ flow, product, date, stock, weather, coverage = 7, late = false, horizon = 21 }) {
  const initial = flow === "initial";
  const later = date === secondDate;
  const rows = stores.map((store, index) => {
    const factor = products[product] * (later ? 1.08 : 1);
    const analogs = [
      { name: "Аналог A · прошлый сезон", days: 5, units: Math.round(store.rate * factor * 5), weight: 0.6 },
      { name: "Аналог Б · прошлый сезон", days: 5, units: Math.round(store.rate * factor * 0.8 * 5), weight: 0.4 },
    ];
    const history = [
      { label: "Полное наличие", days: 5, units: Math.round(store.rate * factor * 5) },
      { label: "Продажи ограничены запасом", days: 2, units: 1 },
      { label: "Товара не было", days: 2, units: 0 },
      { label: "Наличие неизвестно", days: 1, units: 0 },
    ];
    const observed = history[0];
    const signal = initial
      ? sum(analogs.map(row => row.weight * row.units / row.days))
      : sum(history.map(row => row.units)) / sum(history.map(row => row.days));
    const rate = initial ? signal : observed.units / observed.days;
    const uplift = weather ? store.cold * (later ? 0.65 : 1) : 0;
    const arrivalRate = rate * (1 + uplift);
    const dispatchDay = [0, 0, 1, 0, 2][index];
    const arrivalDay = dispatchDay + store.days;
    const covered = arrivalDay + coverage <= horizon;
    const demandInHorizon = (initial ? 0 : Math.round(rate * Math.min(horizon, arrivalDay)))
      + Math.round(arrivalRate * Math.max(0, horizon - arrivalDay));
    const demand = Math.round(arrivalRate * coverage);
    const onHand = initial ? 0 : Math.round(store.onHand * factor) + (later ? (index < 3 ? 5 : 2) : 0);
    const inbound = initial ? 0 : Math.round(store.inbound * products[product]);
    // Confirmed receipts are available at the start of their scheduled day.
    const inboundDay = late && !initial && index === 0 ? arrivalDay + 6 : Math.ceil(store.days / 2);
    let atArrival = onHand;
    for (let day = 0; day < arrivalDay; day++) {
      const receipt = day === inboundDay ? inbound : 0;
      atArrival = Math.max(0, atArrival + receipt - dailyDemand(rate, day));
    }
    if (inboundDay === arrivalDay) atArrival += inbound;
    let balance = atArrival;
    let demandNeed = 0;
    const timeline = Array.from({ length: coverage }, (_, day) => {
      const receipt = day > 0 && arrivalDay + day === inboundDay ? inbound : 0;
      const dayDemand = dailyDemand(arrivalRate, day);
      balance += receipt - dayDemand;
      demandNeed = Math.max(demandNeed, -balance);
      return { day: day + 1, receipt, demand: dayDemand, balance };
    });
    const openingMinimum = initial ? (store.area > 600 ? 8 : 5) : 0;
    const openingNeed = Math.max(0, openingMinimum - atArrival);
    const need = Math.max(demandNeed, openingNeed);
    return { ...store, dispatch: formatDate(date, dispatchDay), arrival: formatDate(date, arrivalDay),
      coverageEnd: formatDate(date, arrivalDay + coverage - 1), covered, demandInHorizon,
      demand, onHand, inbound, inboundDay, atArrival,
      analogs, history, signal, rate, uplift, openingMinimum, openingNeed, demandNeed, timeline,
      netNeed: Math.max(0, -balance), need, baselineWeight: store.area * signal };

  });

  // Synthetic comparison: prioritise by area and historical sales / analogue signal.
  // Both methods see the same DC cap; the baseline does not rank by weather or projected need.
  const baseline = distribute(rows, stock, (row, sent) => row.baselineWeight / (sent + 1), row => row.covered ? stock : 0);
  const minima = distribute(rows, stock, (row, sent) => (row.demand + 1) / (sent + 1), row => row.covered ? row.openingNeed : 0);
  const additional = distribute(rows, stock - sum(minima), (row, sent) => row.demand / (row.atArrival + minima[rows.indexOf(row)] + sent + 1),
    row => row.covered ? row.need - minima[rows.indexOf(row)] : 0);
  return rows.map((row, index) => ({ ...row, baseline: baseline[index], minimumAllocated: minima[index], additionalAllocated: additional[index], recommendation: minima[index] + additional[index] }));
}

if (typeof document !== "undefined") {
  const byId = (id) => document.getElementById(id);
  const controls = byId("controls");
  const approve = byId("approve");
  const download = byId("export");
  const card = byId("card");
  const example = byId("example");
  const dispatchFilter = byId("dispatch-filter");
  const number = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
  const fmt = (value) => number.format(value);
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
    example.disabled = recalculate;
    status(text);
  }

  function render() {
    const options = {
      flow: byId("flow").value, product: byId("product").value,
      date: byId("date").value, stock: byId("stock").valueAsNumber, weather: byId("weather").checked,
      coverage: byId("coverage").valueAsNumber, horizon: byId("horizon").valueAsNumber,
      late: !byId("late").disabled && byId("late").checked,
    };
    const rows = calculate(options);
    plan = { ...options, rows };
    invalidate("");
    byId("demand-heading").textContent = "Спрос за " + options.coverage + " дн.";
    const eligible = rows.filter(row => row.covered);
    approve.disabled = eligible.length === 0;
    const uncovered = (key) => sum(eligible.map(row => simulateWindow(row.timeline, row.atArrival + row[key])));
    byId("horizon-note").textContent = `Горизонт прогноза: ${formatDate(options.date, 0)}–${formatDate(options.date, options.horizon - 1)}. `
      + `У ${rows.length - eligible.length} из ${rows.length} магазинов период покрытия выходит за горизонт. По ним отгрузку не рассчитываем.`;
    const allocated = sum(rows.map(row => row.recommendation));
    byId("method").textContent = options.flow === "initial"
      ? "Первичная партия: спрос оценён по двум аналогам, затем учтён минимум стартовой выкладки."
      : "Пополнение: темп спроса рассчитан по дням полного наличия, затем учтены остаток и поставки в пути.";
    byId("summary").innerHTML = [
      ["Рекомендовано, шт.", allocated],
      ["Остаток на складе, шт.", options.stock - allocated],
      ["Не покрыто базовым планом, шт.", uncovered("baseline")],
      ["Не покрыто рекомендацией, шт.", uncovered("recommendation")],
    ].map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join("");
    byId("rows").innerHTML = rows.map((row, index) => `<tr data-dispatch="${row.dispatch}">
      <td><button type="button" class="details" data-index="${index}">${row.name}</button></td>
      <td>${row.dispatch}</td><td>${row.arrival}</td><td>${row.demandInHorizon}</td>
      ${row.covered ? `<td>${row.demand}</td><td>${row.atArrival}</td><td>${row.need}</td>
      <td>${row.baseline}</td><td>${row.recommendation}</td>
      <td><input class="qty" data-index="${index}" type="number" min="0" max="${row.need}" step="1" value="${row.recommendation}" aria-label="Утвердить для магазина ${row.name}" required></td>`
      : '<td colspan="6">Покрытие вне горизонта</td>'}
    </tr>`).join("");
    dispatchFilter.innerHTML = '<option value="">Все даты</option>' + [...new Set(rows.map(row => row.dispatch))]
      .map(day => `<option value="${day}">${day}</option>`).join("");
    applyDispatchFilter();
  }

  function applyDispatchFilter() {
    const day = dispatchFilter.value;
    const visible = plan.rows.filter(row => !day || row.dispatch === day).length;
    byId("rows").querySelectorAll("tr").forEach(row => { row.hidden = !!day && row.dataset.dispatch !== day; });
    byId("dispatch-note").textContent = `Показано ${visible} из ${plan.rows.length}. Фильтр меняет только список. Итоги и выгрузка относятся ко всему плану.`;
  }

  dispatchFilter.addEventListener("change", applyDispatchFilter);

  controls.addEventListener("input", () => {
    byId("late").disabled = byId("flow").value === "initial";
    invalidate("Параметры изменились. Пересчитайте план.", true);
  });
  controls.addEventListener("submit", (event) => {
    event.preventDefault();
    render();
  });
  byId("rows").addEventListener("input", () => {
    if (!approve.disabled) invalidate("Объёмы изменены. Утвердите план повторно.");
  });
  function openCalculation(index) {
    const row = plan.rows[index];
    const initial = plan.flow === "initial";
    const timing = `<p>Отгрузка: <strong>${row.dispatch}</strong>. В продаже: <strong>${row.arrival}</strong>.
      Покрытие: ${row.arrival}–${row.coverageEnd}. Прогноз рассчитан до ${formatDate(plan.date, plan.horizon - 1)} включительно.</p>`;
    if (!row.covered) {
      byId("card-title").textContent = `${row.name} · покрытие вне горизонта`;
      byId("card-body").innerHTML = timing + "<p>Увеличьте горизонт прогноза или сократите период покрытия и пересчитайте. Эта позиция пока исключена из распределения.</p>";
      card.showModal();
      return;
    }
    const forecastInput = initial
      ? `<p>У нового артикула ещё нет продаж. Используем два синтетических аналога за сопоставимый период сезона. Веса отражают сходство.</p>
        <table><thead><tr><th>Аналог</th><th>Продано / дней в наличии</th><th>Вес</th></tr></thead>
        <tbody>${row.analogs.map(a => `<tr><td>${a.name}</td><td>${a.units} / ${a.days}</td><td>${fmt(a.weight)}</td></tr>`).join("")}</tbody></table>
        <p>${row.analogs.map(a => `(${a.units} ÷ ${a.days}) × ${fmt(a.weight)}`).join(" + ")} = <strong>${fmt(row.rate)} шт./день</strong>.</p>`
      : `<table><thead><tr><th>Наличие в истории</th><th>Дней</th><th>Продано</th></tr></thead>
        <tbody>${row.history.map(h => `<tr><td>${h.label}</td><td>${h.days}</td><td>${h.units}</td></tr>`).join("")}</tbody></table>
        <p>В дни дефицита продажи дают только нижнюю границу спроса. При полном отсутствии товара нулевые продажи ничего не говорят о спросе. Дни с неизвестным наличием тоже исключаем из оценки.</p>
        <p>По всем дням получилось бы ${fmt(row.signal)} шт./день. По дням полного наличия: ${row.history[0].units} ÷ ${row.history[0].days} = <strong>${fmt(row.rate)} шт./день</strong>.</p>
        <p class="muted">Это прозрачная базовая модель. В пилоте её сравним с моделью, которая использует подтверждённые нижние границы при дефиците.</p>`;
    const totalNeed = sum(plan.rows.filter(r => r.covered).map(r => r.need));
    const gap = row.need - row.recommendation;
    const allocated = sum(plan.rows.map(r => r.recommendation));
    const lateExample = !initial && plan.late && index === 0;
    const timeline = lateExample ? `<p>Подтверждённые ${row.inbound} шт. доступны с ${formatDate(plan.date, row.inboundDay)}. Отрицательный баланс показывает накопленную нехватку без новой отгрузки.</p>
      <div class="table-wrap"><table aria-label="Баланс по дням"><thead><tr><th>День покрытия</th><th>Приход, шт.</th><th>Спрос, шт.</th><th>Баланс, шт.</th></tr></thead>
      <tbody>${row.timeline.map(day => `<tr><td>${day.day}</td><td>${day.receipt}</td><td>${day.demand}</td><td>${day.balance}</td></tr>`).join("")}</tbody></table></div>
      <p>По итогу окна не хватило бы ${row.netNeed} шт. Но максимальная нехватка по ходу окна — <strong>${row.demandNeed} шт.</strong> Именно её нужно покрыть новой отгрузкой. Поздний приход не предотвращает уже возникший дефицит.</p>` : "";
    byId("card-title").textContent = `${row.name} · расчёт отгрузки`;
    byId("card-body").innerHTML = timing + `
      <ol class="steps">
        <li><strong>${initial ? "Оценка спроса по аналогам" : "Оценка спроса с учётом дефицита"}</strong>${forecastInput}</li>
        <li><strong>Прогноз на период покрытия</strong>
          <p>${fmt(row.rate)} шт./день × ${fmt(1 + row.uplift)} (погода) × ${plan.coverage} дн. = <strong>${row.demand} шт.</strong> после округления.</p>
          <p class="muted">Погодный коэффициент задан в демоданных. Прибытие ${row.arrival}, доставка ${row.days} дн.</p></li>
        <li><strong>Остаток к приходу и потребность</strong>
          ${initial ? `<p>Перед запуском остаток ${row.atArrival} шт. Минимум выкладки — ${row.openingMinimum} шт.</p>`
            : `<p>Сейчас ${row.onHand} шт., ещё ${row.inbound} шт. в пути. К началу покрытия ожидается <strong>${row.atArrival} шт.</strong> с учётом только доступных к этому моменту приходов и спроса до начала покрытия.</p>`}
          ${timeline}
          <p>${initial ? `Большее из потребности по спросу ${row.demandNeed} и недостающего до минимума выкладки количества ${row.openingNeed}`
            : `Максимальная нехватка по дням периода`} = <strong>${row.need} шт.</strong></p></li>
        <li><strong>Рекомендованная отгрузка</strong>
          <p>Потребность магазинов с полным покрытием горизонтом — ${totalNeed} шт., на складе доступно ${plan.stock} шт. Распределено ${allocated} шт., не покрыто по всем магазинам ${totalNeed - allocated} шт.</p>
          <p>${initial ? `Сначала распределяем запас на стартовую выкладку: этому магазину выделено ${row.minimumAllocated} шт. Затем остаток партии распределяется между магазинами с меньшим покрытием относительно спроса: ещё ${row.additionalAllocated} шт.`
            : "Распределяем по одной единице до исчерпания запаса или потребности. Приоритет выше там, где прогноз спроса больше относительно остатка к приходу и уже выделенных единиц. При равенстве берём первый магазин по порядку строк."}</p>
          <p>Рекомендация <strong>${row.recommendation} шт.</strong>, непокрытая потребность <strong>${gap} шт.</strong></p></li>
      </ol>`;
    card.showModal();
  }

  example.addEventListener("click", () => openCalculation(0));
  byId("rows").addEventListener("click", (event) => {
    const button = event.target.closest("button.details");
    if (button && !example.disabled) openCalculation(Number(button.dataset.index));
  });
  approve.addEventListener("click", () => {
    const fields = [...document.querySelectorAll(".qty")];
    if (!fields.length) return;
    fields.forEach(field => {
      if (!field.validity.valid) {
        if (field.closest("tr").hidden) {
          dispatchFilter.value = "";
          applyDispatchFilter();
        }
      }
    });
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
    committed = new Map(fields.map((field, index) => [Number(field.dataset.index), units[index]]));
    download.disabled = false;
    status(`Утверждено ${sum(units)} шт. Можно скачать CSV.`);
  });
  download.addEventListener("click", () => {
    if (!committed) return;
    const header = "Дата решения;Поток;Артикул;Магазин;Дата отгрузки;Дата доступности;Дней горизонта;Дней покрытия;Прогноз спроса;Рекомендовано;Утверждено";
    const entries = [...committed].map(([index, quantity]) => {
      const row = plan.rows[index];
      return [plan.date,
      plan.flow === "initial" ? "Первичное распределение" : "Пополнение из сезонного запаса",
      plan.product === "jacket" ? "W-104" : "W-218",
      row.name, row.dispatch, row.arrival, plan.horizon, plan.coverage, row.demand, row.recommendation, quantity].join(";");
    });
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
