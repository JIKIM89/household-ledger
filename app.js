const $ = (id) => document.getElementById(id);
const entry = $('entry'), budget = $('budget'), finance = $('finance'), month = $('month');
const prefix = 'our-house-ledger:v1:';
const appPath = location.pathname.replace(/\/index\.html$/, '/').replace(/\/?$/, '/');
const storageKey = prefix + appPath;
const oldKeys = [...new Set([location.pathname, appPath + 'index.html', appPath.slice(0, -1)])]
  .map((path) => prefix + path).filter((key) => key !== storageKey);
const formatter = new Intl.NumberFormat('ko-KR');
const won = (amount) => formatter.format(amount) + '원';
const categories = new Set([...entry.elements.category.options].map((option) => option.value).filter(Boolean));
const categoryItems = [...categories].filter((name) => name !== '병원+장보기');
const categoryLabel = (name) => name === '외식·배달' ? '가족 외식·배달' : name;
const financeLabels = {
  salary: '내 월급', partner: '남편 월급', loan: '집 대출', savings: '두 사람 청년적금',
  housing: '청약', insurance: '과노 보험비', club: '모임비', gift: '이서 증여금',
  fuel: '기름값', utilities: '관리비', stock: '이번 달 주식 납입', events: '가족 행사비'
};
const fixedKeys = Object.keys(financeLabels).slice(2, -1);
const empty = () => ({ version: 1, budgets: {}, categoryBudgets: {}, finances: {}, extraFixed: {}, entries: [] });
let data, editing = null;
const say = (message) => { $('status').textContent = message; };
function formStatus(form) {
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  form.append(status);
  return status;
}
const entryStatus = formStatus(entry);
const budgetStatus = formStatus(budget);
const nextMonthButton = button('다음 달로 넘기기', advanceMonth);
month.insertAdjacentElement('afterend', nextMonthButton);
const periodLabel = document.createElement('p');
nextMonthButton.insertAdjacentElement('afterend', periodLabel);
const previousReport = document.createElement('section');
previousReport.className = 'card';
$('ledger').append(previousReport);
const extraLabel = document.createElement('label');
extraLabel.textContent = '새 고정비 항목 이름';
const extraName = document.createElement('input');
extraName.maxLength = 40;
extraName.placeholder = '예: 인터넷 요금';
extraLabel.append(extraName);
const addFixedButton = button('고정비 항목 추가', addFixed);
finance.querySelector('button[type="submit"]').before(extraLabel, addFixedButton);

function addFixed() {
  const name = extraName.value.trim();
  if (!name || [...Object.values(financeLabels), ...Object.values(data.extraFixed)].includes(name)) {
    $('finance-status').textContent = '비어 있거나 이미 있는 이름이에요. 새 항목 이름을 입력해 주세요.';
    return;
  }
  const key = 'extra_' + crypto.randomUUID();
  if (!persist({ ...data, extraFixed: { ...data.extraFixed, [key]: name } })) {
    $('finance-status').textContent = $('status').textContent;
    return;
  }
  extraName.value = '';
  render(false);
  finance.elements.namedItem(key).focus();
  $('finance-status').textContent = '항목을 추가했어요. 금액을 입력하고 월급과 고정비를 저장해 주세요.';
}

function shiftMonth(value, delta) {
  const [year, number] = value.split('-').map(Number);
  const index = year * 12 + number - 1 + delta;
  return String(Math.floor(index / 12)).padStart(4, '0') + '-' + String(index % 12 + 1).padStart(2, '0');
}

function periodStart(startMonth) {
  return startMonth + (startMonth === '2026-12' ? '-21' : '-20');
}

function periodOf(date) {
  const startMonth = date.slice(0, 7);
  return date < periodStart(startMonth) ? shiftMonth(startMonth, -1) : startMonth;
}

function periodText(startMonth) {
  const end = new Date(periodStart(shiftMonth(startMonth, 1)) + 'T00:00:00Z');
  end.setUTCDate(end.getUTCDate() - 1);
  return [periodStart(startMonth), end.toISOString().slice(0, 10)]
    .map((date) => date.replaceAll('-', '.') + '.').join(' ~ ');
}

function advanceMonth() {
  const from = month.value;
  if (!data || !validDate(from + '-01')) return;
  const to = shiftMonth(from, 1);
  if (!validDate(to + '-01')) return;
  const next = { ...data, activeMonth: to };
  if (data.categoryBudgets[to] === undefined && data.budgets[to] === undefined) {
    if (data.categoryBudgets[from]) next.categoryBudgets = { ...data.categoryBudgets, [to]: data.categoryBudgets[from] };
    else if (data.budgets[from] !== undefined) next.budgets = { ...data.budgets, [to]: data.budgets[from] };
  }
  if (data.finances[to] === undefined && data.finances[from]) {
    // The stock deposit and family events apply to the month in which they were recorded.
    const { stock, events, ...recurring } = data.finances[from];
    next.finances = { ...data.finances, [to]: recurring };
  }
  if (!persist(next)) return;
  month.value = to;
  resetEntry();
  render();
  say(to + ' 가계부를 열었어요. 이 달 예산과 고정비를 확인해 주세요.');
}

function today() {
  const date = new Date();
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0')).join('-');
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validAmount(value, minimum) {
  return Number.isInteger(value) && value >= minimum && value <= 1000000000;
}

function validate(value) {
  if (value?.version !== 1 || !Array.isArray(value.entries) ||
      !value.budgets || typeof value.budgets !== 'object' || Array.isArray(value.budgets)) {
    throw new Error('Invalid format');
  }
  const ids = new Set();
  for (const row of value.entries) {
    if (!row || typeof row.id !== 'string' || !row.id || ids.has(row.id) ||
        !validDate(row.spent_on) || !categories.has(row.category) ||
        !validAmount(row.amount, 1) || typeof row.memo !== 'string' || row.memo.length > 150) {
      throw new Error('Invalid entry');
    }
    ids.add(row.id);
  }
  for (const [key, amount] of Object.entries(value.budgets)) {
    if (!validDate(key + '-01') || !validAmount(amount, 0)) throw new Error('Invalid budget');
  }
  const extraFixed = value.extraFixed ?? {};
  if (!extraFixed || typeof extraFixed !== 'object' || Array.isArray(extraFixed) ||
      Object.entries(extraFixed).some(([key, name]) =>
        !/^extra_[\da-f-]{36}$/i.test(key) || typeof name !== 'string' || !name.trim() || name.length > 40)) {
    throw new Error('Invalid fixed expense categories');
  }
  return {
    version: 1,
    budgets: Object.fromEntries(Object.entries(value.budgets)),
    categoryBudgets: validateMonths(value.categoryBudgets, categoryItems),
    finances: validateMonths(value.finances, [...Object.keys(financeLabels), ...Object.keys(extraFixed)]),
    extraFixed,
    activeMonth: validDate(value.activeMonth + '-01') ? value.activeMonth : undefined,
    entries: value.entries.map(({ id, spent_on, category, amount, memo }) => ({ id, spent_on, category, amount, memo }))
  };
}

function validateMonths(value = {}, fields) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid month data');
  return Object.fromEntries(Object.entries(value).map(([key, amounts]) => {
    if (!validDate(key + '-01') || !amounts || typeof amounts !== 'object' || Array.isArray(amounts)) {
      throw new Error('Invalid month');
    }
    const values = Object.entries(amounts);
    if (values.some(([field, amount]) => !fields.includes(field) || !validAmount(amount, 0))) {
      throw new Error('Invalid amount');
    }
    return [key, Object.fromEntries(values)];
  }));
}

function persist(next) {
  try {
    const serialized = JSON.stringify(next);
    localStorage.setItem(storageKey, serialized);
    if (localStorage.getItem(storageKey) !== serialized) throw new Error('Save verification failed');
    data = next;
    return true;
  } catch {
    say('이 기기에 저장하지 못했어요. 브라우저 저장 공간과 설정을 확인해 주세요.');
    return false;
  }
}

function resetEntry() {
  editing = null;
  entry.reset();
  const date = today();
  entry.elements.spent_on.value = validDate(month.value + '-01') && periodOf(date) !== month.value
    ? periodStart(month.value) : date;
  $('entry-title').textContent = '지출 추가';
  $('save-entry').textContent = '지출 저장';
  $('cancel').hidden = true;
}

function edit(row) {
  editing = row.id;
  for (const key of ['amount', 'category', 'spent_on', 'memo']) entry.elements[key].value = row[key];
  $('entry-title').textContent = '지출 수정';
  $('save-entry').textContent = '수정 저장';
  $('cancel').hidden = false;
  entry.scrollIntoView({ block: 'center' });
  entry.elements.amount.focus();
}

function remove(row) {
  if (!confirm(row.category + ' ' + won(row.amount) + ' 지출을 삭제할까요?')) return;
  if (!persist({ ...data, entries: data.entries.filter((item) => item.id !== row.id) })) return;
  if (editing === row.id) resetEntry();
  render(false);
  say('지출을 삭제했어요.');
}

function button(label, action) {
  const control = document.createElement('button');
  control.type = 'button';
  control.textContent = label;
  control.addEventListener('click', action);
  return control;
}

function addFields(container, labels) {
  for (const [name, text] of Object.entries(labels)) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.name = name;
    input.inputMode = 'numeric';
    input.pattern = '[0-9]+';
    input.placeholder = '0';
    label.append(text, input);
    container.append(label);
  }
}

function tableRow(cells, total = false) {
  const row = document.createElement('tr');
  if (total) row.className = 'table-total';
  cells.forEach((value, index) => {
    const cell = document.createElement(index === 0 ? 'th' : 'td');
    if (index === 0) cell.scope = 'row';
    if (typeof value === 'string') cell.textContent = value;
    else cell.append(value);
    row.append(cell);
  });
  return row;
}

function financeInput(key, value) {
  const input = document.createElement('input');
  input.name = key;
  input.value = value;
  input.inputMode = 'numeric';
  input.pattern = '[0-9,]+';
  input.placeholder = '0';
  input.setAttribute('aria-label', (financeLabels[key] ?? data.extraFixed[key]) + ' (원)');
  return input;
}

const sum = (values) => values.reduce((total, amount) => total + (amount ?? 0), 0);
const usedByCategory = (rows, name) => sum(rows.filter((row) => row.category === name ||
  (name === '장보기·집밥' && row.category === '병원+장보기')).map((row) => row.amount));

function renderPreviousReport(currentPlans) {
  const previous = shiftMonth(month.value, -1);
  const heading = document.createElement('h2');
  heading.textContent = '전달 생활비 결산';
  previousReport.replaceChildren(heading);
  const line = (message) => {
    const paragraph = document.createElement('p');
    paragraph.textContent = message;
    previousReport.append(paragraph);
  };
  line(periodText(previous));
  const entries = data.entries.filter((row) => periodOf(row.spent_on) === previous);
  if (!entries.length) {
    line('전달에 기록한 지출이 없어 아직 결산할 수 없어요.');
    return;
  }
  const plans = data.categoryBudgets[previous];
  const limit = plans ? sum(Object.values(plans)) : data.budgets[previous];
  const ranked = categoryItems.map((name) => ({ name, used: usedByCategory(entries, name) }))
    .sort((a, b) => b.used - a.used);
  const spent = sum(ranked.map(({ used }) => used));
  line('기록한 지출 ' + won(spent) + (limit === undefined ? '' : ' · 예산 ' + won(limit) +
    (spent > limit ? ' · ' + won(spent - limit) + ' 초과' : ' · ' + won(limit - spent) + ' 남음')));
  line('지출이 큰 항목은 ' + ranked.filter(({ used }) => used > 0).slice(0, 3)
    .map(({ name, used }) => categoryLabel(name) + ' ' + won(used)).join(', ') + '이에요.');
  const exceeded = ranked.filter(({ name, used }) => plans?.[name] !== undefined && used > plans[name]);
  if (exceeded.length) line('전달에 예산을 넘긴 항목은 ' + exceeded.map(({ name, used }) =>
    categoryLabel(name) + ' ' + won(used - plans[name]) + ' 초과').join(', ') + '예요.');
  const baseline = currentPlans ?? plans;
  const needs = ranked.filter(({ name, used }) => used > (baseline?.[name] ?? 0));
  const room = ranked.filter(({ name, used }) => (baseline?.[name] ?? 0) > used);
  if (needs.length) {
    line('전달과 비슷하게 쓸 예정이면 ' + needs.map(({ name, used }) =>
      categoryLabel(name) + ' ' + won(used)).join(', ') + '을 이번 달 예산 후보로 검토해 보세요.');
    if (room.length) line('총예산을 유지하려면 지난달에 여유가 있었던 ' + room.map(({ name, used }) =>
      categoryLabel(name) + ' ' + won(baseline[name] - used)).join(', ') + '에서 일부를 옮길 수 있어요.');
  } else {
    line('전달 기록 기준으로는 이번 달 항목별 예산을 늘릴 필요가 없어요.');
  }
  previousReport.append(button('항목별 예산 수정', () => {
    budget.closest('details').open = true;
    budget.scrollIntoView({ block: 'start' });
  }));
}

function render(updateBudget = true) {
  const validPeriod = validDate(month.value + '-01');
  periodLabel.textContent = validPeriod ? periodText(month.value) : '';
  const rows = data.entries.filter((row) => periodOf(row.spent_on) === month.value)
    .sort((a, b) => b.spent_on.localeCompare(a.spent_on));
  const plans = data.categoryBudgets[month.value];
  const amounts = data.finances[month.value] ?? {};
  const limit = plans ? sum(Object.values(plans)) : data.budgets[month.value];
  const spent = rows.reduce((total, row) => total + row.amount, 0);
  $('remaining').textContent = limit === undefined ? '예산 미설정' : won(limit - spent);
  $('totals').textContent = '지출 ' + won(spent) + (limit === undefined ? '' : ' / 예산 ' + won(limit));
  if (updateBudget) {
    for (const name of categoryItems) budget.elements.namedItem(name).value = plans?.[name] ?? '';
  }
  const categoryRows = categoryItems.map((name) => {
    const used = usedByCategory(rows, name);
    const cap = plans?.[name];
    return tableRow([categoryLabel(name), cap === undefined ? '—' : won(cap),
      won(used), cap === undefined ? '—' : won(cap - used)]);
  });
  categoryRows.push(tableRow(['생활비 합계', limit === undefined ? '—' : won(limit),
    won(spent), limit === undefined ? '—' : won(limit - spent)], true));
  $('category-summary').replaceChildren(...categoryRows);
  const allFixedKeys = [...fixedKeys, ...Object.keys(data.extraFixed)];
  const fixed = sum(allFixedKeys.map((key) => amounts[key]));
  const calculated = data.finances[month.value] !== undefined;
  const amountRow = (key) => {
    const existing = finance.elements.namedItem(key);
    const saved = amounts[key] === undefined ? '' : formatter.format(amounts[key]);
    return tableRow([financeLabels[key] ?? data.extraFixed[key], financeInput(key, updateBudget ? saved : existing?.value ?? saved)]);
  };
  const surplus = sum([amounts.salary, amounts.partner]) - fixed - (limit ?? 0) - (amounts.events ?? 0);
  $('finance-summary').replaceChildren(
    ...['salary', 'partner', ...allFixedKeys].map(amountRow),
    tableRow(['고정비·저축 합계', calculated ? won(fixed) : '—'], true),
    amountRow('events'),
    tableRow(['여유금액', calculated && limit !== undefined ? won(surplus) : '—'], true)
  );
  const items = rows.map((row) => {
    const li = document.createElement('li');
    const title = document.createElement('strong');
    title.textContent = row.category + ' · ' + won(row.amount);
    const meta = document.createElement('p');
    meta.textContent = row.spent_on + (row.memo ? ' · ' + row.memo : '');
    const actions = document.createElement('div');
    actions.className = 'actions';
    actions.append(button('수정', () => edit(row)), button('삭제', () => remove(row)));
    li.append(title, meta, actions);
    return li;
  });
  if (!items.length) {
    const emptyRow = document.createElement('li');
    emptyRow.textContent = '이 달에 기록한 지출이 없어요.';
    items.push(emptyRow);
  }
  $('entries').replaceChildren(...items);
  if (validPeriod) renderPreviousReport(plans);
}

entry.addEventListener('submit', (event) => {
  event.preventDefault();
  const row = Object.fromEntries(new FormData(entry));
  row.amount = Number(row.amount);
  if (!validAmount(row.amount, 1) || !validDate(row.spent_on) || !categories.has(row.category)) {
    say('금액, 날짜, 항목을 확인해 주세요.');
    return;
  }
  row.id = editing ?? (crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'));
  const entries = editing ? data.entries.map((item) => item.id === editing ? row : item) : [row, ...data.entries];
  if (!persist({ ...data, entries })) {
    entryStatus.textContent = $('status').textContent;
    return;
  }
  const selected = periodOf(row.spent_on);
  const changedMonth = month.value !== selected;
  month.value = selected;
  resetEntry();
  render(changedMonth);
  say('이 아이폰에 지출을 저장했어요.');
  entryStatus.textContent = '이 기기에 지출을 저장했어요.';
});

function savePlan(event, table, success) {
  event.preventDefault();
  const amounts = Object.fromEntries([...new FormData(event.currentTarget)]
    .map(([field, value]) => [field, Number(value.replaceAll(',', ''))]));
  if (Object.values(amounts).some((value) => !validAmount(value, 0)) || !validDate(month.value + '-01')) {
    say('조회 월과 금액을 확인해 주세요.');
    return;
  }
  if (!persist({ ...data, [table]: { ...data[table], [month.value]: amounts } })) {
    if (table === 'finances') $('finance-status').textContent = $('status').textContent;
    else budgetStatus.textContent = $('status').textContent;
    return;
  }
  if (table === 'finances') {
    for (const [key, amount] of Object.entries(amounts)) finance.elements.namedItem(key).value = formatter.format(amount);
    $('finance-status').textContent = success;
  }
  else budgetStatus.textContent = success;
  render(false);
  say(success);
}

budget.addEventListener('submit', (event) => savePlan(event, 'categoryBudgets', '이번 달 예산을 저장했어요.'));
finance.addEventListener('submit', (event) => savePlan(event, 'finances', '이번 달 월급과 고정비를 저장했어요.'));

$('export').addEventListener('click', () => {
  const file = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = '우리집-가계부-' + today() + '.json';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
});

$('import').addEventListener('change', async (event) => {
  const input = event.currentTarget;
  const file = input.files[0];
  if (!file) return;
  try {
    const backup = validate(JSON.parse(await file.text()));
    const oldCount = data?.entries.length ?? 0;
    const alreadyHasData = !data || oldCount || [data.budgets, data.categoryBudgets, data.finances, data.extraFixed]
      .some((section) => Object.keys(section).length);
    if (alreadyHasData && !confirm('이 기기의 예산과 지출을 백업 파일 내용으로 바꿀까요?')) return;
    if (!persist(backup)) return;
    const months = [...Object.keys(data.budgets), ...Object.keys(data.categoryBudgets),
      ...Object.keys(data.finances), ...data.entries.map((row) => periodOf(row.spent_on))];
    if (data.activeMonth || months.length) month.value = data.activeMonth ?? months.sort().at(-1);
    resetEntry();
    render();
    enableLedger();
    say('백업을 복원했어요.');
  } catch {
    say('가계부 백업 파일을 불러오지 못했어요. 파일을 확인해 주세요.');
  } finally { input.value = ''; }
});

function enableLedger() {
  for (const control of [...entry.elements, ...budget.elements, ...finance.elements, month, nextMonthButton, $('export')]) control.disabled = false;
}

$('cancel').addEventListener('click', resetEntry);
month.addEventListener('change', () => {
  $('finance-status').textContent = '';
  budgetStatus.textContent = '';
  resetEntry();
  render();
});
month.value = periodOf(today());
addFields($('budget-fields'), Object.fromEntries(categoryItems.map((name) => [name, categoryLabel(name)])));
resetEntry();
try {
  let saved = localStorage.getItem(storageKey);
  if (saved === null) {
    for (const key of oldKeys) {
      const candidate = localStorage.getItem(key);
      if (candidate === null) continue;
      try {
        const recovered = validate(JSON.parse(candidate));
        if (persist(recovered)) say('이 기기에 남아 있던 가계부 기록을 불러왔어요.');
        saved = candidate;
        break;
      } catch {
        // Keep the old value intact and check the remaining address variants.
      }
    }
  }
  const initial = $('initial-ledger')?.textContent;
  data = saved !== null ? validate(JSON.parse(saved)) : initial ? validate(JSON.parse(initial)) : empty();
  if (saved === null && initial) month.value = Object.keys(data.finances).sort().at(-1) ?? month.value;
  if (data.activeMonth && data.activeMonth > month.value) month.value = data.activeMonth;
  resetEntry();
  render();
} catch {
  for (const control of [...entry.elements, ...budget.elements, ...finance.elements, month, nextMonthButton, $('export')]) control.disabled = true;
  say('저장된 가계부를 열지 못했어요. 이전에 받은 백업 파일이 있다면 복원해 주세요.');
}

