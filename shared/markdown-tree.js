import {fromMarkdown} from 'mdast-util-from-markdown';
import {gfm} from 'micromark-extension-gfm';
import {gfmFromMarkdown} from 'mdast-util-gfm';
import {frontmatter} from 'micromark-extension-frontmatter';
import {frontmatterFromMarkdown} from 'mdast-util-frontmatter';
import {math} from 'micromark-extension-math';
import {mathFromMarkdown} from 'mdast-util-math';

const parser={
  extensions:[gfm(),math(),frontmatter(['yaml'])],
  mdastExtensions:[gfmFromMarkdown(),mathFromMarkdown(),frontmatterFromMarkdown(['yaml'])],
};
export const markdownTree=text=>fromMarkdown(text,parser);
