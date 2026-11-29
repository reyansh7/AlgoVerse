import { readFileSync } from 'fs';
import { reduceTrace } from '@algoverse/trace';

const traceJson = readFileSync('find_max_verify.trace.json', 'utf-8');
const doc = JSON.parse(traceJson);

console.log(`Events: ${doc.events.length}`);

const { frames } = reduceTrace(doc);
console.log(`Frames: ${frames.length}`);

// Check each frame
for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    if (frame.operation === 'compare' || frame.operation === 'assign') {
        console.log(`\nFrame ${i} (step ${frame.step}, line ${frame.line}):`);
        console.log(`  Operation: ${frame.operation}`);
        console.log(`  Description: ${frame.description}`);
        console.log(`  Variables:`, frame.variables);
        console.log(`  Highlights: indices=${JSON.stringify(frame.highlights.indices)}, kinds=${JSON.stringify(frame.highlights.indexKinds)}`);
        if ('max_value' in frame.variables) {
            console.log(`  max_value = ${frame.variables.max_value}`);
        }
    }
}