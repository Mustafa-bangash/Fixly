import test from 'node:test';
import assert from 'node:assert/strict';
import { SERVICE_CATEGORIES, categorySeedTarget, seedCategories } from '../prisma/seedCategories.js';

function fixture(initial=[]) {
  const records=initial.map(record=>({...record}));
  const writes=[];
  const tx={
    $executeRaw:async()=>0,
    serviceCategory:{
      findMany:async()=>records,
      count:async()=>records.length,
      upsert:async args=>{
        writes.push(args);
        const existing=records.find(record=>record.name===args.where.name);
        if(existing)return existing;
        const created={id:`category-${records.length+1}`,...args.create};records.push(created);return created;
      },
    },
  };
  return {records,writes,prisma:{$transaction:async callback=>callback(tx)}};
}

test('creates the eight requested categories and descriptions using non-overwriting upserts',async()=>{
 const db=fixture();const result=await seedCategories(db.prisma);
 assert.equal(result.count,8);assert.deepEqual(result.inserted,SERVICE_CATEGORIES.map(category=>category.name));
 assert.equal(db.writes.length,8);for(const write of db.writes)assert.deepEqual(write.update,{});
 assert.deepEqual(db.records.map(({name,description})=>({name,description})),SERVICE_CATEGORIES);
});
test('second execution leaves the count and all existing records unchanged',async()=>{
 const db=fixture();await seedCategories(db.prisma);const before=structuredClone(db.records);
 const second=await seedCategories(db.prisma);assert.equal(second.count,8);assert.deepEqual(second.inserted,[]);assert.deepEqual(db.records,before);assert.equal(db.writes.length,8);
});
test('case and surrounding-whitespace variants are preserved without duplicate insertion',async()=>{
 const existing={id:'keep-id',name:'  pLuMbInG  ',description:'Keep this description'};
 const db=fixture([existing]);const result=await seedCategories(db.prisma);
 assert.equal(result.count,8);assert.equal(result.inserted.length,7);assert.deepEqual(db.records[0],existing);assert.equal(db.writes.some(write=>write.where.name==='Plumbing'),false);
});
test('legacy categories stop the seed before writes instead of creating competing categories',async()=>{
 const existing={id:'legacy-id',name:'Electrical',description:'Unchanged'};const db=fixture([existing]);
 await assert.rejects(seedCategories(db.prisma),/approved alignment/);
 assert.deepEqual(db.records,[existing]);assert.equal(db.writes.length,0);
});
test('existing case-insensitive duplicates stop the seed before writes',async()=>{
 const db=fixture([{name:'Plumbing'},{name:'plumbing'}]);
 await assert.rejects(seedCategories(db.prisma),/approved alignment/);assert.equal(db.writes.length,0);
});
test('seed contains exactly the approved canonical names',()=>{
 assert.deepEqual(SERVICE_CATEGORIES.map(category=>category.name),['Plumbing','Electrician','Carpenter','Painter','Sofa Cleaning','Washroom Cleaning','Deep House Cleaning','Water Tank Cleaning']);
});
test('target guard permits only the confirmed local development target',()=>{
 assert.equal(categorySeedTarget('postgresql://user:example@localhost:5432/fixly_db',undefined).database,'fixly_db');
 assert.equal(categorySeedTarget('postgresql://localhost/fixly_db','development').host,'localhost');
 for(const [url,env]of [['postgresql://remote.example/fixly_db','development'],['postgresql://localhost/production','development'],['postgresql://localhost/fixly_db','production'],['postgresql://localhost/fixly_db','staging'],['postgresql://localhost:5433/fixly_db',undefined]])assert.throws(()=>categorySeedTarget(url,env));
});
