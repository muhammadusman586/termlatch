const query = new URLSearchParams(location.search);
const looks = ["window", "cord", "cells"];
const look = looks.includes(query.get("look")) ? query.get("look") : looks[0];
query.delete("look");
query.set("device", "phone");
document.querySelector("iframe").src = `${look}/?${query}`;
