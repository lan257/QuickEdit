import assert from 'node:assert/strict';
import test from 'node:test';
import MarkdownIt from 'markdown-it';
import { installImageSyntax } from '../src/features/markdown/image-syntax.ts';
import { imageReference, localPath, webUrl } from '../src/features/markdown/targets.ts';
const md = new MarkdownIt({html:false});
md.validateLink = url=>!/^javascript:/i.test(url);
installImageSyntax(md);
test('图像支持多种尺寸、空格及括号，HTML 仅提取白名单字段',()=>{
  for(const src of ['![图|120](a.png)','![[a.png|120x80]]','![图](a b(c).png =120x80)','<img src="a.png" width="120" onerror="fail()" style="color:red" srcset="x">']){
    const result=md.render(src);assert.match(result,/width="120"/);assert.match(result,/data-md-src=/);assert.doesNotMatch(result,/\ssrc=|onerror|style=|srcset/);
  }
  assert.doesNotMatch(md.render('`![[a.png]]` <img src="javascript:alert(1)">'),/<img/);
});
test('图片说明保留给辅助技术，预览不弹出原生标题',()=>{
  for (const src of ['![图](a.png "说明")', '![图](a b.png "说明" =120x80)', '<img src="a.png" alt="图" title="说明">', '[![图](a.png "说明")](https://example.org)']) {
    const image = md.render(src).match(/<img\b[^>]*>/)[0];
    assert.match(image, /alt="图"/);
    assert.match(image, /aria-description="说明"/);
    assert.doesNotMatch(image, /\stitle=/);
  }
});
test('本地图片同盘相对引用及跨盘路径可还原中文、百分号与全角空格',()=>{
  const doc='C:\\资料\\章一\\a.md';
  for (const file of ['C:\\资料\\图 片\\旧　图#(50%).png','D:\\目录\\图片.jpg']){
    const ref=imageReference(doc,file);const img=md.parseInline(ref,{})[0].children[0];
    assert.equal(localPath(doc,img.attrGet('data-md-src')),file);
  }
});
test('不读取共享目录、保留设备、流、伪装 URL，不授权凭据型远程链接',()=>{
  for (const bad of ['//host/x.png','%5c%5chost/a.png','C:/CON.png','d:/a:foo.jpg','https://x/a.jpg','%00.png'])assert.equal(localPath('C:/file.md',bad),null);
  for(const bad of ['https://user@example.org/x','http://ipc.localhost/a','javascript:x','file:///C:/1.jpg'])assert.equal(webUrl(bad),null);
});
