function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function sourceLink(source, text = source.name) {
  const link = node('a', text, 'result-source');
  Object.assign(link, { href: source.url, target: '_blank', rel: 'noopener noreferrer' });
  return link;
}

function statusLabel(comparison) {
  if (comparison.status === 'unknown') return 'Нет данных для сравнения';
  if (comparison.viaRecommended) return 'По уровню рекомендаций';
  if (comparison.method === 'listed') return 'Указан в требованиях';
  if (comparison.method === 'index') return comparison.status === 'meets' ? 'На уровне или выше по индексу' : 'Ниже по индексу';
  return comparison.status === 'meets' ? 'Хватает' : 'Меньше нужного';
}

export function showRequirements(data) {
  const section = document.querySelector('[data-requirements]');
  section.replaceChildren();
  section.hidden = !data;
  if (!data) return;

  const heading = node('h3', 'Системные требования');
  heading.id = 'requirements-title';
  const edition = node('p', data.edition, 'requirements-edition');
  const table = node('table', '', 'requirements-table');
  table.setAttribute('role', 'table');
  const header = table.createTHead().insertRow();
  const tiers = [['minimum', 'Минимум'], ['recommended', 'Рекомендации']];
  for (const label of ['Твоя сборка', ...tiers.map(([, title]) => title)]) {
    const cell = node('th', label);
    cell.scope = 'col';
    cell.setAttribute('role', 'columnheader');
    header.append(cell);
  }
  const body = table.createTBody();
  body.setAttribute('role', 'rowgroup');
  const indexes = new Map();
  for (const [kind, label] of [['cpu', 'Процессор'], ['gpu', 'Видеокарта'], ['ram', 'Оперативная память']]) {
    const component = data.components[kind];
    const row = body.insertRow();
    row.setAttribute('role', 'row');
    const cell = node('th', label);
    cell.scope = 'row';
    cell.setAttribute('role', 'rowheader');
    cell.append(node('span', component.model ?? `${component.gb} ГБ`, 'requirements-model'));
    row.append(cell);
    for (const [key, title] of tiers) {
      const comparison = component[key];
      const entry = row.insertCell();
      entry.setAttribute('role', 'cell');
      const mobileLabel = node('span', title, 'requirements-mobile-label');
      mobileLabel.setAttribute('aria-hidden', 'true');
      entry.append(mobileLabel, node('span', statusLabel(comparison)));
      if (comparison.method === 'index') {
        entry.append(node('span', comparison.reference, 'requirements-model'));
        indexes.set(comparison.index.name, comparison.index);
      }
    }
  }

  const details = node('details', '', 'result-method');
  details.append(node('summary', 'Комплектующие и условия Rockstar'));
  const references = node('div', '', 'requirements-references');
  for (const [key, title] of tiers) {
    const requirement = data[key];
    const group = node('div');
    const gpu = requirement.gpu.map(([model, vramGb]) => `${model} (${vramGb} ГБ VRAM)`).join(' или ');
    const ram = `${requirement.ramGb} ГБ RAM${requirement.ramNote ? ` (${requirement.ramNote})` : ''}`;
    const list = node('ul');
    for (const text of [requirement.cpu.join(' или '), gpu, ram, requirement.os, requirement.storage]) {
      list.append(node('li', text));
    }
    group.append(node('h4', title), list);
    references.append(group);
  }
  details.append(references);
  if (indexes.size) {
    const links = node('p', '', 'requirements-links');
    for (const source of indexes.values()) links.append(sourceLink(source));
    details.append(links);
  }
  const note = node('p', data.note, 'requirements-note');
  section.append(heading, edition, table, note, sourceLink(data.source, 'Требования на сайте Rockstar Games'), details);
}
