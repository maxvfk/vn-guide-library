export function el(tag, content, className) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  if (className) node.className = className;
  return node;
}

export function append(parent, ...children) {
  for (const child of children) {
    if (child) parent.append(child);
  }
  return parent;
}

export function button(label, action, className) {
  const control = el('button', label, className);
  control.type = 'button';
  control.addEventListener('click', action);
  return control;
}

export function paragraph(text, className) {
  return text ? el('p', text, className) : null;
}

export function card(title, className = '') {
  const section = el('section', undefined, 'card ' + className);
  if (title) section.append(el('h3', title));
  return section;
}

export function option(value, label) {
  const node = el('option', label);
  node.value = value;
  return node;
}
