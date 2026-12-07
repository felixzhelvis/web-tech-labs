const feedbackForm = document.getElementById('feedback-form');
const feedbackStatus = document.getElementById('feedback-status');
const feedbackFields = feedbackForm.querySelector('fieldset');
const feedbackSubmit = feedbackForm.querySelector('button[type="submit"]');
const feedbackTextFields = [feedbackForm.elements.name, feedbackForm.elements.message];

feedbackTextFields.forEach(field => {
    field.addEventListener('input', () => field.setCustomValidity(''));
});

feedbackForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (feedbackFields.disabled) return;

    const data = new FormData(feedbackForm);
    for (const field of feedbackTextFields) {
        const value = field.value.trim();
        if (!value) {
            field.setCustomValidity(field.name === 'name' ? 'Укажите ваше имя.' : 'Напишите сообщение.');
            field.reportValidity();
            return;
        }
        data.set(field.name, value);
    }

    feedbackFields.disabled = true;
    feedbackSubmit.textContent = 'Отправляем…';
    feedbackStatus.removeAttribute('data-error');
    feedbackStatus.textContent = 'Отправляем сообщение…';

    try {
        const response = await fetch('/', {
            method: 'POST',
            body: new URLSearchParams(data)
        });
        if (!response.ok) throw new Error('Сообщение не принято');

        feedbackForm.reset();
        feedbackStatus.textContent = 'Сообщение отправлено. Спасибо!';
    } catch {
        feedbackStatus.setAttribute('data-error', '');
        feedbackStatus.textContent = 'Сообщение не отправилось. Проверьте подключение и попробуйте ещё раз.';
    } finally {
        feedbackFields.disabled = false;
        feedbackSubmit.textContent = 'Отправить сообщение';
        if (document.activeElement === document.body) feedbackSubmit.focus();
    }
});
