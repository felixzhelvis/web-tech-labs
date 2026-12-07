const orderOwnerKey = 'moslunch-order-owner';

function getOrderOwner() {
    try {
        let owner = localStorage.getItem(orderOwnerKey);
        if (!owner) {
            owner = crypto.randomUUID();
            localStorage.setItem(orderOwnerKey, owner);
        }
        return owner;
    } catch {
        throw new Error('Для работы с заказами разрешите хранение данных сайта в браузере.');
    }
}

async function requestOrders(method = 'GET', id = null, order = null) {
    const headers = { Authorization: `Bearer ${getOrderOwner()}` };
    const options = { method, headers, cache: 'no-store' };
    if (order) {
        headers['Content-Type'] = 'application/json';
        options.body = JSON.stringify(order);
    }

    const path = id === null ? '/labs/api/orders' : `/labs/api/orders/${encodeURIComponent(id)}`;
    let response;
    try {
        response = await fetch(path, options);
    } catch {
        throw new Error('Не удалось связаться с сервером. Проверьте подключение и повторите попытку.');
    }

    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
        throw new Error(data?.error || 'Сервер не смог обработать запрос. Попробуйте ещё раз.');
    }
    return data;
}

function getMoscowTime() {
    return new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Moscow',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
    }).format(new Date());
}
