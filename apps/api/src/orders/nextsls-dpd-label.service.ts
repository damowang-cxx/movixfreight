import { Injectable } from '@nestjs/common';
import { execFile } from 'child_process';
import { resolve } from 'path';
import { NextslsRequestError } from '../connectors/nextsls-dpd.connector';

/** Processes supplier PDFs once, before they can be stored or published. */
@Injectable()
export class NextslsDpdLabelService {
  async sanitize(content: Uint8Array): Promise<Buffer> {
    const source = Buffer.from(content);
    const fail = (reason: string) => new NextslsRequestError(`新智慧 DPD 面单电话处理失败，原件未发布（${reason}），请人工核查原单`, null, null, 'LOCAL');
    if (source.length > 10_000_000 || source.subarray(0, 5).toString('ascii') !== '%PDF-') throw fail('INVALID_PDF');

    return new Promise<Buffer>((resolveResult, reject) => {
      const child = execFile(
        process.env.NEXTSLS_DPD_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3'),
        [resolve(__dirname, '../../scripts/nextsls_dpd_label.py')],
        { encoding: 'buffer', timeout: 15_000, maxBuffer: 10_000_000, windowsHide: true },
        (error, stdout, stderr) => {
          if (error) {
            const reason = /NEXTSLS_DPD_LABEL_ERROR:([A-Z_]+)/.exec(stderr.toString('utf8'))?.[1] ?? 'PROCESSOR_UNAVAILABLE_OR_TIMED_OUT';
            reject(fail(reason));
          } else if (stdout.length > 10_000_000 || stdout.subarray(0, 5).toString('ascii') !== '%PDF-') {
            reject(fail('INVALID_PROCESSOR_OUTPUT'));
          } else {
            resolveResult(stdout);
          }
        },
      );
      // A processor may reject input early. EPIPE must not crash the Worker.
      child.stdin?.on('error', () => {});
      child.stdin?.end(source);
    });
  }
}
