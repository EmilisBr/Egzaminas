const notice = document.querySelector('#notice');
const authSection = document.querySelector('#auth-section');
const accountSection = document.querySelector('#account-section');
const faqList = document.querySelector('#faq-list');

async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'The request failed.');
  return data;
}

function showNotice(message, isError = false) {
  notice.textContent = message;
  notice.className = `alert ${isError ? 'alert-danger' : 'alert-success'}`;
}

function clearNotice() {
  notice.textContent = '';
  notice.className = 'alert d-none';
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function loadCategories() {
  const { categories } = await api('/api/categories');
  const filter = document.querySelector('#filter-category');
  const requestCategory = document.querySelector('#request-category');
  requestCategory.replaceChildren(new Option('No category', ''));

  for (const category of categories) {
    filter.add(new Option(category.name, category.id));
    requestCategory.add(new Option(category.name, category.id));
  }
}

function renderFaqEntry(entry) {
  const card = element('article', 'card');
  const content = element('div', 'card-body');
  const meta = element('p', 'small text-secondary mb-2', entry.category || 'General');
  const title = element('h3', 'h5', entry.title);
  const question = element('p', 'mb-3');
  question.append(element('strong', '', 'Question: '), document.createTextNode(entry.question));
  const answer = element('p', 'mb-3');
  answer.append(element('strong', '', 'Answer: '), document.createTextNode(entry.answer));
  const footer = element('div', 'd-flex flex-wrap align-items-center gap-2');
  footer.append(element('span', 'small text-secondary me-1', 'Was this helpful?'));

  for (const choice of [
    { value: true, label: `Yes (${entry.helpful_count})` },
    { value: false, label: `No (${entry.not_helpful_count})` },
  ]) {
    const button = element('button', 'btn btn-sm btn-outline-primary', choice.label);
    button.type = 'button';
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await api(`/api/answers/${entry.answer_id}/votes`, {
          method: 'POST',
          body: JSON.stringify({ helpful: choice.value }),
        });
        await loadFaq();
      } catch (error) {
        button.disabled = false;
        showNotice(error.message, true);
      }
    });
    footer.append(button);
  }

  content.append(meta, title, question, answer, footer);
  card.append(content);
  return card;
}

async function loadFaq() {
  faqList.replaceChildren();
  const params = new URLSearchParams();
  const search = document.querySelector('#search-text').value.trim();
  const category = document.querySelector('#filter-category').value;
  if (search) params.set('search', search);
  if (category) params.set('category', category);

  const { entries } = await api(`/api/faq?${params.toString()}`);
  if (entries.length === 0) {
    faqList.append(element('p', 'text-secondary mb-0', 'No published answers match those filters yet.'));
    return;
  }
  for (const entry of entries) faqList.append(renderFaqEntry(entry));
}

function renderMyQuestions(questions) {
  const list = document.querySelector('#my-questions');
  list.replaceChildren();
  if (questions.length === 0) {
    list.append(element('p', 'text-secondary mb-0', 'You have not sent any requests yet.'));
    return;
  }

  const labels = {
    submitted: 'Submitted',
    under_review: 'Under review',
    resolved: 'Resolved',
  };
  for (const question of questions) {
    const item = element('div', 'list-group-item');
    const heading = element('div', 'd-flex flex-wrap justify-content-between gap-2');
    heading.append(
      element('strong', '', question.title),
      element('span', 'badge text-bg-secondary', labels[question.status] || question.status)
    );
    item.append(
      heading,
      element('p', 'small text-secondary mt-2 mb-1', `${question.request_type} · ${question.category || 'Uncategorized'}`),
      element('p', 'mb-2', question.body)
    );
    if (question.latest_answer) {
      item.append(element('div', 'alert alert-light border mb-0', `Latest answer: ${question.latest_answer}`));
    }
    list.append(item);
  }
}

async function loadMyQuestions() {
  const { questions } = await api('/api/my/questions');
  renderMyQuestions(questions);
}

async function refreshAccount() {
  const { user } = await api('/api/me');
  authSection.classList.toggle('d-none', Boolean(user));
  accountSection.classList.toggle('d-none', !user);
  if (user) {
    document.querySelector('#account-name').textContent = `Signed in as ${user.name} (${user.email})`;
    document.querySelector('#admin-link').classList.toggle('d-none', user.role !== 'admin');
    await loadMyQuestions();
  }
}

document.querySelector('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  clearNotice();
  try {
    await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: document.querySelector('#login-email').value,
        password: document.querySelector('#login-password').value,
      }),
    });
    event.target.reset();
    await refreshAccount();
    showNotice('You are signed in.');
  } catch (error) {
    showNotice(error.message, true);
  }
});

document.querySelector('#register-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  clearNotice();
  try {
    await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: document.querySelector('#register-name').value,
        email: document.querySelector('#register-email').value,
        password: document.querySelector('#register-password').value,
      }),
    });
    event.target.reset();
    await refreshAccount();
    showNotice('Your account has been created.');
  } catch (error) {
    showNotice(error.message, true);
  }
});

document.querySelector('#logout-button').addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', { method: 'POST' });
    await refreshAccount();
    showNotice('You are signed out.');
  } catch (error) {
    showNotice(error.message, true);
  }
});

document.querySelector('#request-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  clearNotice();
  try {
    await api('/api/questions', {
      method: 'POST',
      body: JSON.stringify({
        requestType: document.querySelector('#request-type').value,
        categoryId: document.querySelector('#request-category').value || null,
        title: document.querySelector('#request-title').value,
        body: document.querySelector('#request-body').value,
      }),
    });
    event.target.reset();
    await loadMyQuestions();
    showNotice('Your request has been submitted.');
  } catch (error) {
    showNotice(error.message, true);
  }
});

document.querySelector('#search-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await loadFaq();
  } catch (error) {
    showNotice(error.message, true);
  }
});

Promise.all([loadCategories(), refreshAccount(), loadFaq()])
  .catch((error) => showNotice(error.message, true));
