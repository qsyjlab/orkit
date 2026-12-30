const target = import.meta.env.VITE_TARGET ?? 'default'
const app = document.querySelector<HTMLDivElement>('#app')

if (app) {
  app.innerHTML = `
    <h1>orkit · Vite</h1>
    <p>mode target: <strong>${target}</strong></p>
    <p>由 orkit 分配端口并通过 PORT 注入。</p>
  `
}
