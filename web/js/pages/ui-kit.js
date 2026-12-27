/* 教务业务页共用：受控弹窗表单、空状态、状态徽标与错误提示。 */
import { icon, esc, openModal, closeModal, toast } from '../core.js';

export const ROLE = () => window.__cjRole || '';
export const canAcademic = role => ['admin', 'sysadmin', 'college_admin'].includes(role);
export const canAdmin = role => ['admin', 'sysadmin'].includes(role);

export function emptyState(iconName, title, text) {
  return `<div class="empty-state"><div class="empty-icon">${icon(iconName, 25)}</div><h3>${esc(title)}</h3><p>${esc(text)}</p></div>`;
}

export function loadingPanel(text = '正在读取教务数据…') {
  return `<div class="panel panel-pad se-loading"><span class="spinner"></span><span>${esc(text)}</span></div>`;
}

export function errorPanel(err, retryId = '') {
  return `<div class="notice danger se-error">${icon('alertCircle', 18)}<div><strong>数据读取未完成</strong><p>${esc(err?.message || '请稍后重试。')}</p>${retryId ? `<button class="btn btn-outline btn-sm" id="${retryId}">${icon('refresh', 14)}重新加载</button>` : ''}</div></div>`;
}

export function fieldHtml(f, value) {
  const v = value === undefined || value === null ? (f.default ?? '') : value;
  const cls = `field ${f.full ? 'span-2' : ''}`;
  const req = f.required ? ' required' : '';
  const id = `se-f-${f.name}`;
  let control;
  if (f.type === 'select') {
    control = `<select id="${id}" name="${f.name}"${req}>${(f.options || []).map(o => `<option value="${esc(o.value)}"${String(o.value) === String(v) ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
  } else if (f.type === 'textarea') {
    control = `<textarea id="${id}" name="${f.name}" rows="${f.rows || 4}" placeholder="${esc(f.placeholder || '')}"${req}>${esc(v)}</textarea>`;
  } else if (f.type === 'checkbox') {
    return `<label class="se-check ${cls}"><input type="checkbox" id="${id}" name="${f.name}"${v ? ' checked' : ''}><span>${esc(f.label)}</span></label>`;
  } else {
    const min = f.min !== undefined ? ` min="${f.min}"` : ''; const max = f.max !== undefined ? ` max="${f.max}"` : '';
    const step = f.step !== undefined ? ` step="${f.step}"` : '';
    control = `<input id="${id}" name="${f.name}" type="${f.type || 'text'}" value="${esc(v)}" placeholder="${esc(f.placeholder || '')}"${req}${min}${max}${step}>`;
  }
  return `<div class="${cls}"><label class="form-label" for="${id}">${esc(f.label)}${f.required ? ' <span class="req-mark">*</span>' : ''}</label>${control}${f.hint ? `<small class="field-hint">${esc(f.hint)}</small>` : ''}</div>`;
}

/**
 * 打开真实表单：校验、提交、服务端报错回显；只有服务端成功才关闭。
 * fields.type: text / number / date / time / select / textarea / checkbox；number 会自动转换。
 */
export function openForm({ title, subtitle = '', iconName = 'edit', size = 'lg', fields, initial = {}, submitText = '保存', onSubmit, onSuccess }) {
  const formId = `se-form-${Date.now()}`;
  const body = `<div class="form-alert se-form-alert" role="alert" hidden></div><form id="${formId}" class="form-grid" novalidate>${fields.map(f => fieldHtml(f, initial[f.name])).join('')}</form>`;
  const modal = openModal({
    title, subtitle, iconName, size, body,
    footer: `<button type="button" class="btn btn-outline" data-modal-close>取消</button><button type="submit" form="${formId}" class="btn btn-primary" id="${formId}-submit">${icon('save', 15)}${esc(submitText)}</button>`,
  });
  const form = modal.querySelector('form');
  const alertBox = modal.querySelector('.se-form-alert');
  const submit = modal.querySelector(`#${formId}-submit`);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    alertBox.hidden = true;
    if (!form.reportValidity()) return;
    const fd = new FormData(form); const payload = {};
    for (const f of fields) {
      if (f.type === 'checkbox') payload[f.name] = fd.get(f.name) === 'on';
      else {
        const raw = String(fd.get(f.name) ?? '').trim();
        if (f.type === 'number') payload[f.name] = raw === '' ? null : Number(raw);
        else payload[f.name] = raw;
      }
    }
    submit.disabled = true; submit.classList.add('is-busy');
    const original = submit.innerHTML; submit.innerHTML = `<span class="spinner sm"></span><span>正在保存…</span>`;
    try {
      const result = await onSubmit(payload);
      closeModal(true);
      toast(result?.message || '已保存，数据已实时更新。', 'success', '操作成功');
      await onSuccess?.(result);
    } catch (err) {
      alertBox.textContent = err?.message || '保存未完成，请稍后重试。';
      alertBox.hidden = false;
      const target = err?.detail?.field ? modal.querySelector(`[name="${err.detail.field}"]`) : null;
      if (target) target.focus();
      else alertBox.scrollIntoView({ block: 'nearest' });
      submit.disabled = false; submit.classList.remove('is-busy'); submit.innerHTML = original;
    }
  });
  return modal;
}

export function table(headers, rows, empty = '暂无记录') {
  if (!rows.length) return emptyState('fileText', '暂无符合条件的记录', empty);
  return `<div class="table-scroll"><table class="data-table"><thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

export function statusBadge(text, tone = 'gray') { return `<span class="badge ${tone}">${esc(text)}</span>`; }

export function escapeAttr(v) { return esc(v).replace(/\n/g, '&#10;').replace(/\r/g, ''); }

export const WEEKDAYS = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
