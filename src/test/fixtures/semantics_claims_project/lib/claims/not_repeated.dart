import 'package:flutter/material.dart';

import 'self_identified.dart';

/// One page of a PageView is on screen at a time.
class PagerPage extends StatelessWidget {
  const PagerPage({super.key});

  @override
  Widget build(BuildContext context) {
    return PageView(
      children: [
        ConfirmButton(onPressed: () {}),
        ConfirmButton(onPressed: () {}),
      ],
    );
  }
}

class GridPage extends StatelessWidget {
  const GridPage({super.key, required this.count});

  final int count;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        // Only the first item is the button.
        ...List.generate(count, (index) {
          if (index == 0) {
            return ConfirmButton(onPressed: () {});
          }
          return Text('$index');
        }),
        // Every item but the first is one.
        Expanded(
          child: ListView.builder(
            itemCount: count,
            itemBuilder: (context, index) => index == 0 ? const Text('header') : ConfirmButton(onPressed: () {}),
          ),
        ),
      ],
    );
  }
}

/// `map` of a value that may be there (an Option, an Either) builds one widget, not one per item.
class NicknamePage extends StatelessWidget {
  const NicknamePage({super.key, required this.nickname, required this.aliases});

  final Option<String> nickname;
  final List<String> aliases;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        nickname
            .map(
              (value) => Semantics(
                identifier: 'claims.nickname.edit',
                child: TextButton(onPressed: () {}, child: Text('Edit $value')),
              ),
            )
            .getOrElse(() => const SizedBox()),
        ...aliases.map(
          (alias) => Semantics(
            identifier: 'claims.nickname.alias',
            child: TextButton(onPressed: () {}, child: Text('Use $alias')),
          ),
        ),
        Wrap(
          children: aliases
              .map(
                (alias) => Semantics(
                  identifier: 'claims.nickname.remove',
                  child: TextButton(onPressed: () {}, child: Text('Remove $alias')),
                ),
              )
              .toList(),
        ),
      ],
    );
  }
}
