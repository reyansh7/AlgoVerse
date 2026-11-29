"""Rewrite a Python module with every user-chosen identifier replaced by an
opaque one (q0, q1, ...). Used by the M4 name-independence test: recognition
of the renamed program must equal recognition of the original.

Renamed: function, class, parameter, local/global variable names and attribute
names the module itself assigns. Kept: dunder names, builtins, imported names,
and attributes the module never assigns (e.g. list.append).
"""
import ast
import builtins
import sys


def rename(src: str) -> str:
    tree = ast.parse(src)
    keep = set(dir(builtins)) | {"self"}
    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            keep |= {(a.asname or a.name).split(".")[0] for a in node.names}
    defined: list[str] = []
    attrs: list[str] = []

    def define(n: str) -> None:
        if n not in keep and not (n.startswith("__") and n.endswith("__")) and n not in defined:
            defined.append(n)

    def define_attr(n: str) -> None:
        # attribute names live in their own namespace: a field called `next`
        # is renamed even though the builtin `next` is kept
        if not (n.startswith("__") and n.endswith("__")) and n not in attrs:
            attrs.append(n)

    for node in ast.walk(tree):
        if isinstance(node, ast.ClassDef):
            define(node.name)
            for item in node.body:
                if isinstance(item, ast.FunctionDef):
                    define_attr(item.name)
        elif isinstance(node, ast.FunctionDef):
            define(node.name)
        elif isinstance(node, ast.arg):
            define(node.arg)
        elif isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
            define(node.id)
        elif isinstance(node, ast.Attribute) and isinstance(node.ctx, ast.Store):
            define_attr(node.attr)
    names = {n: f"q{i}" for i, n in enumerate(defined)}
    attr_names = {n: f"f{i}" for i, n in enumerate(attrs)}

    methods = {item.name for c in ast.walk(tree) if isinstance(c, ast.ClassDef) for item in c.body if isinstance(item, ast.FunctionDef)}

    class T(ast.NodeTransformer):
        def visit_Name(self, node):
            node.id = names.get(node.id, node.id)
            return node

        def visit_Attribute(self, node):
            self.generic_visit(node)
            node.attr = attr_names.get(node.attr, node.attr)
            return node

        def visit_FunctionDef(self, node):
            self.generic_visit(node)
            node.name = attr_names.get(node.name, node.name) if node.name in methods else names.get(node.name, node.name)
            return node

        def visit_ClassDef(self, node):
            self.generic_visit(node)
            node.name = names.get(node.name, node.name)
            return node

        def visit_arg(self, node):
            node.arg = names.get(node.arg, node.arg)
            return node

    # drop docstrings so no prose hint survives either
    for node in ast.walk(tree):
        body = getattr(node, "body", None)
        if isinstance(body, list) and body and isinstance(body[0], ast.Expr) and isinstance(getattr(body[0], "value", None), ast.Constant) and isinstance(body[0].value.value, str):
            body.pop(0)
            if not body:
                body.append(ast.Pass())
    return ast.unparse(ast.fix_missing_locations(T().visit(tree))) + "\n", {**names, **{"." + k: v for k, v in attr_names.items()}}


if __name__ == "__main__":
    out, names = rename(open(sys.argv[1], encoding="utf-8").read())
    open(sys.argv[2], "w", encoding="utf-8").write(out)
    print(" ".join(f"{k}->{v}" for k, v in names.items()))
