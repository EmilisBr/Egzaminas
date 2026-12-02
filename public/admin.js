const notice = document.querySelector('#notice');
const loginSection = document.querySelector('#login-section');
const dashboard = document.querySelector('#dashboard');
const questionsList = document.querySelector('#questions-list');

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

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function loadCategories() {
  return (await api('/api/categories')).categories;
}

async function saveQuestion(questionId, change) {
  await api(`/api/admin/questions/${questionId}`, {
    method: 'PATCH',
    body: JSON.stringify(change),
  });
  await loadQuestions();
  showNotice('Request updated.');
}

function renderQuestion(question, categories) {
  const card = element('article', 'card');
  const content = element('div', 'card-body');
  const heading = element('div', 'd-flex flex-wrap justify-content-between gap-2');
  const title = element('h2', 'h5 mb-0', question.title);
  const type = element(
    'span',
    'badge text-bg-secondary',
    question.request_type === 'complaint' ? 'Complaint' : 'Question'
  );
  heading.append(title, type);

  const details = element('p', 'mt-3 mb-2', question.body);
  const customer = element(
    'p',
    'small text-secondary',
    `From ${question.customer_name} (${question.customer_email}) · ${question.created_at}`
  );
  const controls = element('div', 'row g-3 border-top pt-3');

  const statusWrap = element('div', 'col-md-4');
  const statusLabel = element('label', 'form-label', 'Status');
  const status = element('select', 'form-select');
  statusLabel.htmlFor = `status-${question.id}`;
  status.id = `status-${question.id}`;
  for (const [value, label] of [
    ['submitted', 'Submitted'],
    ['under_review', 'Under review'],
    ['resolved', 'Resolved'],
  ]) {
    status.add(new Option(label, value, false, question.status === value));
  }
  status.addEventListener('change', () => saveQuestion(question.id, { status: status.value }).catch((error) => showNotice(error.message, true)));
  statusWrap.append(statusLabel, status);

  const categoryWrap = element('div', 'col-md-4');
  const categoryLabel = element('label', 'form-label', 'Category');
  const category = element('select', 'form-select');
  categoryLabel.htmlFor = `category-${question.id}`;
  category.id = `category-${question.id}`;
  category.add(new Option('No category', ''));
  for (const item of categories) {
    category.add(new Option(item.name, item.id, false, item.id === question.category_id));
  }
  category.addEventListener('change', () => {
    const categoryId = category.value ? Number(category.value) : null;
    saveQuestion(question.id, { categoryId }).catch((error) => showNotice(error.message, true));
  });
  categoryWrap.append(categoryLabel, category);

  const publicWrap = element('div', 'col-md-4 d-flex align-items-end pb-2');
  const publicLabel = element('label', 'form-check-label', 'Publish as a public answer');
  const publicCheckbox = element('input', 'form-check-input me-2');
  publicCheckbox.type = 'checkbox';
  publicCheckbox.checked = Boolean(question.is_public);
  publicCheckbox.addEventListener('change', () => {
    saveQuestion(question.id, { isPublic: publicCheckbox.checked })
      .catch((error) => showNotice(error.message, true));
  });
  const publicCheck = element('div', 'form-check');
  publicCheck.append(publicCheckbox, publicLabel);
  publicWrap.append(publicCheck);
  controls.append(statusWrap, categoryWrap, publicWrap);

  const answers = element('div', 'mt-3');
  answers.append(element('h3', 'h6', 'Answers'));
  if (question.answers.length === 0) {
    answers.append(element('p', 'text-secondary small', 'No answer has been added.'));
  } else {
    for (const answer of question.answers) {
      const answerItem = element('div', 'border rounded p-2 mb-2');
      answerItem.append(
        element('p', 'mb-1', answer.body),
        element('span', 'small text-secondary', `By ${answer.admin_name} · ${answer.created_at}`)
      );
      answers.append(answerItem);
    }
  }

  const answerForm = element('form', 'mt-3');
  const answerLabel = element('label', 'form-label', 'Write an answer');
  const answerInput = element('textarea', 'form-control mb-2');
  answerInput.rows = 3;
  answerInput.minLength = 2;
  answerInput.maxLength = 5000;
  answerInput.required = true;
  const answerButton = element('button', 'btn btn-primary btn-sm', 'Save answer');
  answerButton.type = 'submit';
  answerForm.append(answerLabel, answerInput, answerButton);
  answerForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await api(`/api/admin/questions/${question.id}/answers`, {
        method: 'POST',
        body: JSON.stringify({ body: answerInput.value }),
      });
      await loadQuestions();
      showNotice('Answer saved.');
    } catch (error) {
      showNotice(error.message, true);
    }
  });

  content.append(heading, customer, details, controls, answers, answerForm);
  card.append(content);
  return card;
}

async function loadQuestions() {
  const [{ questions }, categories] = await Promise.all([
    api('/api/admin/questions'),
    loadCategories(),
  ]);
  questionsList.replaceChildren();
  if (questions.length === 0) {
    questionsList.append(element('p', 'text-secondary', 'There are no requests yet.'));
    return;
  }
  for (const question of questions) {
    questionsList.append(renderQuestion(question, categories));
  }
}

async function checkSession() {
  const { user } = await api('/api/me');
  if (!user) {
    loginSection.classList.remove('d-none');
    dashboard.classList.add('d-none');
    return;
  }
  if (user.role !== 'admin') {
    loginSection.classList.remove('d-none');
    dashboard.classList.add('d-none');
    showNotice('This account is not an administrator. Sign in with an admin account.', true);
    return;
  }
  loginSection.classList.add('d-none');
  dashboard.classList.remove('d-none');
  document.querySelector('#admin-name').textContent = `Signed in as ${user.name}`;
  await loadQuestions();
}

document.querySelector('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: document.querySelector('#login-email').value,
        password: document.querySelector('#login-password').value,
      }),
    });
    event.target.reset();
    await checkSession();
  } catch (error) {
    showNotice(error.message, true);
  }
});

document.querySelector('#logout-button').addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', { method: 'POST' });
    await checkSession();
    showNotice('You are signed out.');
  } catch (error) {
    showNotice(error.message, true);
  }
});

checkSession().catch((error) => showNotice(error.message, true));
