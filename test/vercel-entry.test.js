const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const handler = require('../api/[...path]');
test('serverless entry fails closed in production and when preview configuration is missing', async () => {
  const previous={ VERCEL_ENV:process.env.VERCEL_ENV, ENABLE_PREVIEW_API:process.env.ENABLE_PREVIEW_API, DATABASE_URL:process.env.DATABASE_URL, APP_ORIGIN:process.env.APP_ORIGIN };
  const app=express(); app.use(handler);
  try {
    process.env.VERCEL_ENV='production'; process.env.ENABLE_PREVIEW_API='true';
    await request(app).get('/api/health').expect(503);
    process.env.VERCEL_ENV='preview'; delete process.env.DATABASE_URL; delete process.env.APP_ORIGIN;
    const response=await request(app).get('/api/health').expect(503);
    assert.match(response.body.error,/not been configured/);
    process.env.ENABLE_PREVIEW_API='false';
    await request(app).get('/api/health').expect(503);
  } finally {
    for (const [key,value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key]=value; }
  }
});
