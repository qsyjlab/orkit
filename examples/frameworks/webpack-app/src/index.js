/* global __ORKIT_MODE__ */
const app = document.querySelector('#app')

if (app) {
  app.innerHTML = `
    <h1>orkit · Webpack</h1>
    <p>ORKIT_MODE: <strong>${__ORKIT_MODE__}</strong></p>
    <p>由 orkit 通过 script 适配器执行 webpack。</p>
  `
}
