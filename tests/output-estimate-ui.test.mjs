import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { mountOutputEstimate } from "../output-estimate-ui.js";
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
test("A late cancelled estimate never replaces newer settings or an actual saved size",async()=>{
  const dom=new JSDOM("<div></div>"),host=dom.window.document.querySelector("div"),cancelled=[];
  let resolveOld,requestNumber=0,unsubscribed=false;
  const api={estimateOutput:()=>++requestNumber===1?new Promise(resolve=>resolveOld=resolve):Promise.resolve(["new"]),cancel:async id=>cancelled.push(id),onChange:()=>()=>{unsubscribed=true;},state:async()=>({entries:[],jobs:[{id:"old",status:"completed",estimateResult:{minBytes:1024,maxBytes:1024}},{id:"new",status:"completed",estimateResult:{minBytes:4096,maxBytes:4096}}]})};
  const ui=mountOutputEstimate(host,api,()=>({operation:"media.quick"}),()=>10000);
  try{ui.schedule();await wait(730);assert.equal(typeof resolveOld,"function");ui.schedule();resolveOld(["old"]);await wait(730);assert.ok(cancelled.includes("old"));assert.match(host.textContent,/4.0 KB/);assert.doesNotMatch(host.textContent,/1.0 KB/);ui.actual(8192);await wait(1050);assert.match(host.textContent,/Gerçek çıktı boyutu · 8.0 KB/);}finally{ui.dispose();dom.window.close();}assert.equal(unsubscribed,true);
});
