import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseFirst } from '../app/ui/first.mjs';

const none = { problem: 'It is not installed', signedIn: null };
const out = { signedIn: false };
const unsure = { signedIn: null };
const asking = { signedIn: null, asking: true };
const choose = (agents, { projects = [], first = null, late = false, project = null } = {}) => chooseFirst({ agents, projects, project }, first, late);
const projects = [{}];

test('the page to sign in on comes first only when nobody is signed in', () => {
  for (const agents of [[none, none], [none, out], [out, out]]) for (const had of [[], projects]) assert.equal(choose(agents, { projects: had }), 'agents');
  for (const signedIn of [true, 'key']) assert.equal(choose([out, none, { signedIn }, asking]), 'projects');
  // Signed in to one that cannot be used: a part of it is missing.
  assert.equal(choose([{ signedIn: true, problem: 'One more part is missing' }]), 'agents');
});

test('an agent that does not say it, or a key, keeps nobody from the projects', () => {
  for (const one of [unsure, { ...out, hasKey: true }]) {
    assert.equal(choose([one, out], { projects }), 'projects');
    assert.equal(choose([one, out]), 'agents');
  }
});

test('a slow answer is waited for, and not for ever', () => {
  for (const agents of [[], [asking, out]]) {
    assert.equal(choose(agents, { projects }), null);
    assert.equal(choose(agents, { projects, late: true }), 'projects');
    assert.equal(choose(agents, { late: true }), 'agents');
  }
});

test('what stands there stays, until somebody signs in', () => {
  assert.equal(choose([out], { first: 'projects' }), 'projects');
  assert.equal(choose([unsure], { first: 'agents', projects }), 'agents');
  assert.equal(choose([{ signedIn: true }], { first: 'agents' }), 'projects');
  assert.equal(choose([out], { project: {} }), 'projects');
});
