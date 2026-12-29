const realNow = Date.now.bind(Date);
let shift = 0;
Date.now = () => realNow() + shift;
process.on("SIGUSR2", () => {
  shift += 301_000;
});
