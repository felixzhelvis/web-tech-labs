import { createHash, randomUUID } from 'node:crypto';
import { getStore } from '@netlify/blobs';
import catalog from '../../dishes.json' with { type: 'json' };

const ordersPath = '/labs/api/orders';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const dishFields = {
    soup_id: 'soup',
    main_course_id: 'main-course',
    salad_id: 'salad',
    drink_id: 'drink',
    dessert_id: 'dessert'
};
const contactFields = {
    full_name: { label: 'имя', max: 120 },
    email: { label: 'электронную почту', max: 254 },
    phone: { label: 'телефон', max: 40 },
    delivery_address: { label: 'адрес доставки', max: 250 }
};
const moscowTime = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Moscow',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
});

export const config = {
    path: ['/labs/api/orders', '/labs/api/orders/:id']
};

class OrderError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function json(data, status = 200, headers = {}) {
    return Response.json(data, {
        status,
        headers: { 'Cache-Control': 'no-store', ...headers }
    });
}

function getOwnerKey(request) {
    const authorization = request.headers.get('Authorization') || '';
    const [scheme, key, extra] = authorization.split(' ');
    if (scheme.toLowerCase() !== 'bearer' || extra !== undefined || !uuid.test(key || '')) {
        throw new OrderError(401, 'Для доступа к заказам нужен ключ браузера.');
    }
    return createHash('sha256').update(key.toLowerCase()).digest('hex');
}

async function readJson(request) {
    const contentType = request.headers.get('Content-Type') || '';
    if (contentType.split(';')[0].trim().toLowerCase() !== 'application/json') {
        throw new OrderError(415, 'Отправьте данные заказа в формате JSON.');
    }

    const text = await request.text();
    if (text.length > 16000) throw new OrderError(413, 'Данные заказа слишком длинные.');

    let body;
    try {
        body = JSON.parse(text);
    } catch {
        throw new OrderError(400, 'Не удалось прочитать данные заказа.');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new OrderError(400, 'Не удалось прочитать данные заказа.');
    }
    return body;
}

function readDelivery(body, previous = {}) {
    const delivery = {};
    for (const [field, { label, max }] of Object.entries(contactFields)) {
        const value = Object.hasOwn(body, field) ? body[field] : previous[field];
        if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
            throw new OrderError(400, `Проверьте ${label}.`);
        }
        delivery[field] = value.trim();
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(delivery.email)) {
        throw new OrderError(400, 'Проверьте электронную почту.');
    }

    delivery.comment = Object.hasOwn(body, 'comment') ? body.comment : previous.comment ?? '';
    if (typeof delivery.comment !== 'string' || delivery.comment.length > 1000) {
        throw new OrderError(400, 'Комментарий должен содержать не более 1000 символов.');
    }
    delivery.comment = delivery.comment.trim();
    delivery.delivery_type = Object.hasOwn(body, 'delivery_type') ? body.delivery_type : previous.delivery_type;
    delivery.delivery_time = null;

    if (delivery.delivery_type === 'by_time') {
        const time = Object.hasOwn(body, 'delivery_time') ? body.delivery_time : previous.delivery_time;
        if (typeof time !== 'string' || !/^\d{2}:[0-5]\d$/.test(time) ||
            time < '07:00' || time > '23:00' || Number(time.slice(3)) % 5 !== 0) {
            throw new OrderError(400, 'Укажите время доставки с 07:00 до 23:00 с шагом в 5 минут.');
        }
        const timeChanged = previous.delivery_type !== 'by_time' || time !== previous.delivery_time;
        if (timeChanged && time < moscowTime.format(new Date())) {
            throw new OrderError(400, 'Укажите время доставки, которое ещё не прошло.');
        }
        delivery.delivery_time = time;
    } else if (delivery.delivery_type !== 'now') {
        throw new OrderError(400, 'Выберите способ доставки.');
    }
    return delivery;
}

function createOrder(id, body) {
    const order = { id, ...readDelivery(body) };
    const subscribe = body.subscribe ?? 0;
    if (subscribe !== 0 && subscribe !== 1) {
        throw new OrderError(400, 'Проверьте значение подписки.');
    }
    order.subscribe = subscribe;
    order.dishes = [];

    for (const [field, category] of Object.entries(dishFields)) {
        const dishId = body[field] ?? null;
        order[field] = dishId;
        if (dishId === null) continue;
        const dish = catalog.find(item => item.id === dishId && item.category === category);
        if (!dish) throw new OrderError(400, 'Одно из выбранных блюд недоступно.');
        order.dishes.push({ id: dish.id, name: dish.name, price: dish.price });
    }

    if (!order.drink_id || !(order.main_course_id || (order.soup_id && order.salad_id))) {
        throw new OrderError(400, 'Выберите одно из доступных комбо.');
    }

    order.total = order.dishes.reduce((total, dish) => total + dish.price, 0);
    order.created_at = new Date().toISOString();
    order.updated_at = order.created_at;
    return order;
}

export async function handleOrders(request, store) {
    try {
        const owner = getOwnerKey(request);
        const path = new URL(request.url).pathname;
        const prefix = `${ordersPath}/`;
        const id = path.startsWith(prefix) ? path.slice(prefix.length).toLowerCase() : '';
        if (path !== ordersPath && !uuid.test(id)) {
            throw new OrderError(404, 'Заказ не найден.');
        }

        const method = request.method;
        const allowed = id ? ['GET', 'PUT', 'DELETE'] : ['GET', 'POST'];
        if (!allowed.includes(method)) {
            return json({ error: 'Метод не поддерживается.' }, 405, { Allow: allowed.join(', ') });
        }

        let body;
        let newId;
        if (method === 'POST' || method === 'PUT') body = await readJson(request);
        if (method === 'POST') {
            if (body.request_id !== undefined &&
                (typeof body.request_id !== 'string' || !uuid.test(body.request_id))) {
                throw new OrderError(400, 'Некорректный идентификатор запроса.');
            }
            newId = body.request_id?.toLowerCase() || randomUUID();
        }

        const orderStore = store ?? getStore({ name: 'moslunch-orders', consistency: 'strong' });
        for (let attempt = 0; attempt < 5; attempt++) {
            const entry = await orderStore.getWithMetadata(owner, { type: 'json' });
            const { orders, deletedIds } = entry?.data ?? { orders: [], deletedIds: [] };
            const index = orders.findIndex(order => order.id === (id || newId));

            if (method === 'GET' && !id) {
                return json(orders.sort((a, b) => b.created_at.localeCompare(a.created_at)));
            }
            if (id && index === -1) throw new OrderError(404, 'Заказ не найден.');
            if (method === 'GET') return json(orders[index]);

            let result;
            if (method === 'POST') {
                if (index !== -1) return json(orders[index]);
                if (deletedIds.includes(newId)) throw new OrderError(409, 'Этот заказ уже был удалён.');
                if (orders.length >= 10) throw new OrderError(409, 'Можно хранить не более 10 заказов.');
                result = createOrder(newId, body);
                orders.unshift(result);
            } else if (method === 'PUT') {
                const previous = orders[index];
                result = { ...previous, ...readDelivery(body, previous), updated_at: new Date().toISOString() };
                orders[index] = result;
            } else {
                [result] = orders.splice(index, 1);
                deletedIds.push(id);
            }

            // Сохраняем только если список не успел изменить другой запрос.
            const condition = entry ? { onlyIfMatch: entry.etag } : { onlyIfNew: true };
            const { modified } = await orderStore.setJSON(owner, {
                orders,
                deletedIds: deletedIds.slice(-40)
            }, condition);

            if (modified) return json(result, method === 'POST' ? 201 : 200);
        }
        throw new OrderError(409, 'Заказы уже обновляются. Повторите попытку.');
    } catch (error) {
        if (error instanceof OrderError) return json({ error: error.message }, error.status);
        console.error('Orders API storage failure', error.name);
        return json({ error: 'Не удалось обратиться к хранилищу заказов. Попробуйте позже.' }, 500);
    }
}

export default function orders(request) {
    return handleOrders(request);
}
