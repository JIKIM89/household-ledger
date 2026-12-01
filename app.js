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
const empty = () => ({ version: 1, budgets: {}, categoryBudgets: {}, finances: {}, entries: [] });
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

function today() {
  const date = new Date();
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0')).join('-');
}

// Period keys use the month in which the payday period starts.
function periodKey(date) {
  let [year, monthNumber, day] = date.split('-').map(Number);
  if (day < 20) {
    monthNumber -= 1;
    if (monthNumber === 0) {
      year -= 1;
      monthNumber = 12;
    }
  }
  return String(year).padStart(4, '0') + '-' + String(monthNumber).padStart(2, '0');
}

function periodLabel(key) {
  const [year, monthNumber] = key.split('-').map(Number);
  const nextYear = monthNumber === 12 ? year + 1 : year;
  const nextMonth = monthNumber === 12 ? 1 : monthNumber + 1;
  return `${year}년 ${monthNumber}월 20일 ~ ${nextYear}년 ${nextMonth}월 19일`;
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
  return {
    version: 1,
    budgets: Object.fromEntries(Object.entries(value.budgets)),
    categoryBudgets: validateMonths(value.categoryBudgets, categoryItems),
    finances: validateMonths(value.finances, Object.keys(financeLabels)),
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
  entry.elements.spent_on.value = today();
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
  input.setAttribute('aria-label', financeLabels[key] + ' (원)');
  return input;
}

function render(updateBudget = true) {
  if (!validDate(month.value + '-01')) return;
  $('period-range').textContent = periodLabel(month.value);
  const rows = data.entries.filter((row) => periodKey(row.spent_on) === month.value)
    .sort((a, b) => b.spent_on.localeCompare(a.spent_on));
  const plans = data.categoryBudgets[month.value];
  const amounts = data.finances[month.value] ?? {};
  const sum = (values) => values.reduce((total, amount) => total + (amount ?? 0), 0);
  const limit = plans ? sum(Object.values(plans)) : data.budgets[month.value];
  const spent = rows.reduce((total, row) => total + row.amount, 0);
  $('remaining').textContent = limit === undefined ? '예산 미설정' : won(limit - spent);
  $('totals').textContent = '지출 ' + won(spent) + (limit === undefined ? '' : ' / 예산 ' + won(limit));
  if (updateBudget) {
    for (const name of categoryItems) budget.elements.namedItem(name).value = plans?.[name] ?? '';
  }
  const categoryRows = categoryItems.map((name) => {
    const used = sum(rows.filter((row) => row.category === name ||
      (name === '장보기·집밥' && row.category === '병원+장보기')).map((row) => row.amount));
    const cap = plans?.[name];
    return tableRow([categoryLabel(name), cap === undefined ? '—' : won(cap),
      won(used), cap === undefined ? '—' : won(cap - used)]);
  });
  categoryRows.push(tableRow(['생활비 합계', limit === undefined ? '—' : won(limit),
    won(spent), limit === undefined ? '—' : won(limit - spent)], true));
  $('category-summary').replaceChildren(...categoryRows);
  const fixed = sum(fixedKeys.map((key) => amounts[key]));
  const calculated = data.finances[month.value] !== undefined;
  const amountRow = (key) => {
    const existing = finance.elements.namedItem(key);
    const saved = amounts[key] === undefined ? '' : formatter.format(amounts[key]);
    return tableRow([financeLabels[key], financeInput(key, updateBudget ? saved : existing?.value ?? saved)]);
  };
  const surplus = sum([amounts.salary, amounts.partner]) - fixed - (limit ?? 0) - (amounts.events ?? 0);
  $('finance-summary').replaceChildren(
    ...['salary', 'partner', ...fixedKeys].map(amountRow),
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
    emptyRow.textContent = '이 기간에 기록한 지출이 없어요.';
    items.push(emptyRow);
  }
  $('entries').replaceChildren(...items);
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
  const selected = periodKey(row.spent_on);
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
    say('시작 월과 금액을 확인해 주세요.');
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

budget.addEventListener('submit', (event) => savePlan(event, 'categoryBudgets', '선택한 기간의 예산을 저장했어요.'));
finance.addEventListener('submit', (event) => savePlan(event, 'finances', '선택한 기간의 월급과 고정비를 저장했어요.'));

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
    const alreadyHasData = !data || oldCount || Object.keys(data.budgets).length;
    if (alreadyHasData && !confirm('이 기기의 예산과 지출을 백업 파일 내용으로 바꿀까요?')) return;
    if (!persist(backup)) return;
    resetEntry();
    const months = [...Object.keys(data.budgets), ...Object.keys(data.categoryBudgets),
      ...Object.keys(data.finances), ...data.entries.map((row) => periodKey(row.spent_on))];
    if (months.length) month.value = months.sort().at(-1);
    render();
    enableLedger();
    say('백업을 복원했어요.');
  } catch {
    say('가계부 백업 파일을 불러오지 못했어요. 파일을 확인해 주세요.');
  } finally { input.value = ''; }
});

function enableLedger() {
  for (const control of [...entry.elements, ...budget.elements, ...finance.elements, month, $('export')]) control.disabled = false;
}

$('cancel').addEventListener('click', resetEntry);
month.addEventListener('change', () => {
  $('finance-status').textContent = '';
  budgetStatus.textContent = '';
  render();
});
month.value = periodKey(today());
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
  render();
} catch {
  for (const control of [...entry.elements, ...budget.elements, ...finance.elements, month, $('export')]) control.disabled = true;
  say('저장된 가계부를 열지 못했어요. 이전에 받은 백업 파일이 있다면 복원해 주세요.');
}

