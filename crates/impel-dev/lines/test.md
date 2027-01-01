It races the queue. The test waits **200 milliseconds and hopes** the retry has finished. On a busy runner it has not.

```diff upload-queue.test.ts
 it('drains after a retry', async () => {
   queue.push(failingUpload);
-  await sleep(200);
+  await queue.idle();
   expect(queue.size).toBe(0);
 });
```

Waiting for the queue itself removes the guess, and the test gets faster too.
