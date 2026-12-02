const notice = document.querySelector('#notice');

document.querySelector('#register-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  notice.className = 'alert d-none';
  try {
    const response = await fetch('/api/auth/register-admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        setupKey: document.querySelector('#setup-key').value,
        name: document.querySelector('#name').value,
        email: document.querySelector('#email').value,
        password: document.querySelector('#password').value,
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Registration failed.');
    window.location.assign('/admin.html');
  } catch (error) {
    notice.textContent = error.message;
    notice.className = 'alert alert-danger';
  }
});
