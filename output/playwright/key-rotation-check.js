async (page) => {
  const count = async () => page.evaluate(async () => (await (await fetch('/api/__rotation-test')).json()).rotations);
  await page.getByRole('cell', { name: '密钥轮换联调客户', exact: true }).click();
  await page.getByRole('button', { name: '轮换密钥', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  if (await count() !== 0) throw new Error('取消轮换不应发送请求');
  await page.getByRole('button', { name: '轮换密钥', exact: true }).click();
  await page.getByRole('button', { name: '确认轮换', exact: true }).click();
  await page.getByText('请立即安全保存：关闭此窗口后系统无法再次显示此密钥', { exact: true }).waitFor();
  if (await count() !== 1) throw new Error('确认轮换应仅发送一次请求');
  const input = page.locator('.api-key-reveal input');
  if (await input.inputValue() !== 'mvx_fixture_new.MOCK_ONLY_NOT_A_REAL_KEY') throw new Error('未显示新密钥');
  await page.getByText('API 密钥已轮换，旧密钥已失效', { exact: true }).waitFor();
  await page.getByRole('dialog', { name: '客户详情 · 密钥轮换联调客户' }).getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('dialog', { name: '客户详情 · 密钥轮换联调客户' }).waitFor({ state: 'hidden', timeout: 5000 });
  await page.getByRole('cell', { name: '密钥轮换联调客户', exact: true }).click();
  await page.getByRole('button', { name: '轮换密钥', exact: true }).waitFor();
  await input.waitFor({ state: 'detached', timeout: 5000 });
  if (await page.locator('.api-key-reveal').count() !== 0) throw new Error('重新打开详情不应保留明文');
  await page.evaluate(() => { window.__failRotation = true; });
  await page.getByRole('button', { name: '轮换密钥', exact: true }).click();
  await page.getByRole('button', { name: '确认轮换', exact: true }).click();
  await page.getByText('模拟轮换失败，请稍后重试', { exact: true }).waitFor();
  if (await count() !== 2) throw new Error('失败应仅发送一次请求');
  if (await page.locator('.api-key-reveal').count() !== 0) throw new Error('失败不应显示密钥');
  console.log('PASS: 取消不发送请求、确认仅一次、新密钥显示、成功提示、关闭清除明文、失败可见且不重试');
}
