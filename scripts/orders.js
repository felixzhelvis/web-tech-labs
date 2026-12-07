const ordersRows = document.getElementById('orders-rows');
const ordersScroll = document.getElementById('orders-scroll');
const ordersStatus = document.getElementById('orders-status');
const ordersError = document.getElementById('orders-error');
const ordersRetry = document.getElementById('orders-retry');
const ordersEmpty = document.getElementById('orders-empty');
const detailsDialog = document.getElementById('order-details-dialog');
const detailsData = document.getElementById('order-details-data');
const editDialog = document.getElementById('order-edit-dialog');
const editForm = document.getElementById('order-edit-form');
const deleteDialog = document.getElementById('order-delete-dialog');
const deleteForm = document.getElementById('order-delete-form');

const orderDateFormat = new Intl.DateTimeFormat('ru-RU', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Europe/Moscow'
});
const priceFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const orderActions = [
    { type: 'details', label: 'Подробнее' },
    { type: 'edit', label: 'Редактирование' },
    { type: 'delete', label: 'Удаление' }
];

let orders = [];
let activeOrder;
let dialogLoad = 0;
let loadingOrders = false;

function formatOrderDate(date) {
    return orderDateFormat.format(new Date(date));
}

function formatPrice(price) {
    return `${priceFormat.format(price)} ₽`;
}

function formatDelivery(order) {
    return order.delivery_type === 'by_time' ? order.delivery_time : 'Как можно скорее (с 7:00 до 23:00)';
}

function renderOrders() {
    orders.sort((first, second) => new Date(second.created_at) - new Date(first.created_at));
    ordersRows.replaceChildren();

    orders.forEach((order, index) => {
        const row = ordersRows.insertRow();
        row.dataset.id = order.id;

        const number = document.createElement('th');
        number.scope = 'row';
        number.textContent = index + 1;
        row.appendChild(number);

        const date = document.createElement('time');
        date.dateTime = order.created_at;
        date.textContent = formatOrderDate(order.created_at);
        row.insertCell().appendChild(date);
        row.insertCell().textContent = order.dishes.map(dish => dish.name).join(', ');
        row.insertCell().textContent = formatPrice(order.total);
        row.insertCell().textContent = formatDelivery(order);

        const actions = row.insertCell();
        orderActions.forEach(action => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'order-row-action';
            button.dataset.action = action.type;
            button.textContent = action.label;
            button.setAttribute('aria-label', `${action.label} — заказ № ${index + 1}`);
            actions.appendChild(button);
        });
    });

    ordersScroll.hidden = orders.length === 0;
    ordersEmpty.hidden = orders.length > 0;
}

async function loadOrders() {
    if (loadingOrders) return;
    loadingOrders = true;
    ordersStatus.textContent = 'Загружаем заказы…';
    ordersError.textContent = '';
    ordersRetry.hidden = true;

    try {
        const list = await requestOrders();
        if (!Array.isArray(list)) throw new Error('Сервер вернул некорректный список заказов.');
        orders = list;
        renderOrders();
    } catch (error) {
        ordersError.textContent = error.message;
        ordersRetry.hidden = false;
    } finally {
        ordersStatus.textContent = '';
        loadingOrders = false;
    }
}

function renderDetails(order) {
    detailsData.replaceChildren();
    const fields = [
        ['Дата оформления', formatOrderDate(order.created_at)],
        ['Имя', order.full_name],
        ['Электронная почта', order.email],
        ['Телефон', order.phone],
        ['Адрес доставки', order.delivery_address],
        ['Время доставки', formatDelivery(order)],
        ['Комментарий', order.comment || '—'],
        ['Подписка на рассылку', Number(order.subscribe) ? 'Да' : 'Нет'],
        ['Состав заказа', ''],
        ['Стоимость заказа', formatPrice(order.total)]
    ];

    fields.forEach(([label, value]) => {
        const term = document.createElement('dt');
        const detail = document.createElement('dd');
        term.textContent = label;
        detail.textContent = value;
        if (label === 'Состав заказа') {
            const list = document.createElement('ul');
            order.dishes.forEach(dish => {
                const item = document.createElement('li');
                item.textContent = `${dish.name} — ${formatPrice(dish.price)}`;
                list.appendChild(item);
            });
            detail.appendChild(list);
        }
        detailsData.append(term, detail);
    });
    detailsData.hidden = false;
}

function updateEditTime() {
    const byTime = editForm.elements.delivery_type.value === 'by_time';
    editForm.elements.delivery_time.required = byTime;
    editForm.elements.delivery_time.disabled = !byTime;
}

function populateEditForm(order) {
    const fields = ['full_name', 'email', 'phone', 'delivery_address', 'delivery_type', 'delivery_time', 'comment'];
    fields.forEach(name => {
        editForm.elements[name].value = order[name] ?? '';
    });
    updateEditTime();
}

async function openOrder(order, action) {
    ordersStatus.textContent = '';
    const dialog = action === 'details' ? detailsDialog : editDialog;
    const status = dialog.querySelector('.order-dialog-status');
    const error = dialog.querySelector('.orders-error');
    error.textContent = '';
    status.textContent = 'Загружаем заказ…';

    if (action === 'details') {
        detailsData.hidden = true;
    } else {
        editForm.hidden = true;
        editForm.querySelector('[type="submit"]').disabled = true;
    }

    dialog.showModal();
    const loadId = ++dialogLoad;

    try {
        const freshOrder = await requestOrders('GET', order.id);
        if (!dialog.open || loadId !== dialogLoad) return;

        if (action === 'details') {
            renderDetails(freshOrder);
        } else {
            activeOrder = freshOrder;
            editForm.reset();
            populateEditForm(freshOrder);
            editForm.hidden = false;
            editForm.querySelector('[type="submit"]').disabled = false;
        }
    } catch (requestError) {
        if (dialog.open && loadId === dialogLoad) error.textContent = requestError.message;
    } finally {
        if (loadId === dialogLoad) status.textContent = '';
    }
}

async function changeOrder(dialog, method, data) {
    if (dialog.dataset.sending) return;

    const id = activeOrder.id;
    const error = dialog.querySelector('.orders-error');
    const buttons = dialog.querySelectorAll('button');
    const submit = dialog.querySelector('[type="submit"]');
    const submitText = submit.textContent;
    const focusTarget = document.activeElement;
    error.textContent = '';
    dialog.dataset.sending = 'true';
    dialog.setAttribute('aria-busy', 'true');
    buttons.forEach(button => { button.disabled = true; });
    submit.textContent = method === 'DELETE' ? 'Удаляем…' : 'Сохраняем…';

    try {
        const changedOrder = await requestOrders(method, id, data);
        if (method === 'DELETE') {
            orders = orders.filter(order => order.id !== id);
        } else {
            orders = orders.map(order => order.id === id ? changedOrder : order);
        }

        renderOrders();
        dialog.close();
        const row = Array.from(ordersRows.rows).find(item => item.dataset.id === id);
        const focusAfterClose = row?.querySelector('[data-action="edit"]') ||
            ordersRows.querySelector('button') || document.getElementById('orders-title');
        focusAfterClose.focus();
        ordersStatus.textContent = method === 'DELETE' ? 'Заказ удалён.' : 'Заказ успешно изменён.';
    } catch (requestError) {
        error.textContent = requestError.message;
    } finally {
        delete dialog.dataset.sending;
        dialog.removeAttribute('aria-busy');
        buttons.forEach(button => { button.disabled = false; });
        submit.textContent = submitText;
        if (dialog.open) focusTarget.focus();
    }
}

ordersRows.addEventListener('click', event => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const order = orders.find(item => item.id === button.closest('tr').dataset.id);
    const action = button.dataset.action;

    if (action === 'delete') {
        activeOrder = order;
        ordersStatus.textContent = '';
        deleteDialog.querySelector('.orders-error').textContent = '';
        document.getElementById('order-delete-question').textContent =
            `Удалить заказ от ${formatOrderDate(order.created_at)}?`;
        deleteDialog.showModal();
    } else {
        openOrder(order, action);
    }
});

editForm.elements.delivery_type.forEach(radio => radio.addEventListener('change', updateEditTime));

editForm.addEventListener('submit', event => {
    event.preventDefault();
    if (editDialog.dataset.sending || !activeOrder) return;

    const changes = {};
    for (const [name, value] of new FormData(editForm)) {
        const enteredValue = value.trim();
        if (enteredValue !== (activeOrder[name] ?? '')) changes[name] = enteredValue;
    }

    if (changes.delivery_time && changes.delivery_time < getMoscowTime()) {
        editDialog.querySelector('.orders-error').textContent = 'Укажите время доставки, которое ещё не прошло.';
        editForm.elements.delivery_time.focus();
        return;
    }
    if (Object.keys(changes).length === 0) {
        editDialog.close();
        ordersStatus.textContent = 'В заказе ничего не изменилось.';
        return;
    }
    changeOrder(editDialog, 'PUT', changes);
});

deleteForm.addEventListener('submit', event => {
    event.preventDefault();
    changeOrder(deleteDialog, 'DELETE');
});

document.querySelectorAll('.order-dialog').forEach(dialog => {
    dialog.querySelectorAll('[data-close]').forEach(button => {
        button.addEventListener('click', () => dialog.close());
    });
    dialog.addEventListener('cancel', event => {
        if (dialog.dataset.sending) event.preventDefault();
    });
});

ordersRetry.addEventListener('click', loadOrders);
window.addEventListener('pageshow', event => {
    if (event.persisted && !document.querySelector('.order-dialog[open]')) loadOrders();
});
loadOrders();
