import 'package:flutter/cupertino.dart';
import 'package:flutter/material.dart';

/// A button whose handler has a name of its own.
class PressButton extends StatelessWidget {
  const PressButton({super.key, required this.press, required this.semanticsIdentifier});

  final VoidCallback press;
  final String semanticsIdentifier;

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: semanticsIdentifier, child: InkWell(onTap: press, child: const Text('Open')));
}

/// One control with one literal each: right while one of them is on screen.
class TabBody extends StatelessWidget {
  const TabBody({super.key});

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: 'one.tab_body.refresh', child: IconButton(onPressed: () {}, icon: const Icon(Icons.refresh)));
}

class FirstTile extends StatelessWidget {
  const FirstTile({super.key});

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: 'one.first_tile.open', child: InkWell(onTap: () {}, child: const Text('First')));
}

class SecondTile extends StatelessWidget {
  const SecondTile({super.key});

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: 'one.second_tile.open', child: InkWell(onTap: () {}, child: const Text('Second')));
}

class OtherTile extends StatelessWidget {
  const OtherTile({super.key});

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: 'one.other_tile.open', child: InkWell(onTap: () {}, child: const Text('Other')));
}

class ExprFirst extends StatelessWidget {
  const ExprFirst({super.key});

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: 'one.expr_first.open', child: InkWell(onTap: () {}, child: const Text('First')));
}

class ExprOther extends StatelessWidget {
  const ExprOther({super.key});

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: 'one.expr_other.open', child: InkWell(onTap: () {}, child: const Text('Other')));
}

class TabContent extends StatelessWidget {
  const TabContent({super.key});

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: 'one.tab_content.open', child: InkWell(onTap: () {}, child: const Text('Tab')));
}

class StoredLink extends StatelessWidget {
  const StoredLink({super.key});

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: 'one.stored_link.open', child: InkWell(onTap: () {}, child: const Text('Help')));
}

class PickedLink extends StatelessWidget {
  const PickedLink({super.key});

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: 'one.picked_link.open', child: InkWell(onTap: () {}, child: const Text('Help')));
}

class LocalLink extends StatelessWidget {
  const LocalLink({super.key});

  @override
  Widget build(BuildContext context) =>
      Semantics(identifier: 'one.local_link.open', child: InkWell(onTap: () {}, child: const Text('Help')));
}

class OneAtATimePage extends StatefulWidget {
  const OneAtATimePage({super.key, required this.items});

  final List<String> items;

  @override
  State<OneAtATimePage> createState() => _OneAtATimePageState();
}

class _OneAtATimePageState extends State<OneAtATimePage> {
  int _index = 0;
  // Pages kept in a field: which of them is shown is decided where the field is read.
  final _pages = const [StoredLink(), StoredLink()];

  @override
  Widget build(BuildContext context) {
    final items = widget.items;
    // A local list that ends up as the children of a column: both are on screen.
    final links = <Widget>[const LocalLink(), const LocalLink()];
    return Column(children: [
      // A dialog opened by a handler that is not called on...: one dialog is open at a time.
      Expanded(child: ListView.builder(itemBuilder: (context, index) => PressButton(
        semanticsIdentifier: 'one.row.${items[index]}',
        press: () => showDialog<void>(context: context, builder: (_) => AlertDialog(actions: [
          Semantics(identifier: 'one.dialog.yes', child: TextButton(onPressed: () {}, child: const Text('Yes'))),
        ])),
      ))),
      // A sheet opened by a local function of the row builder.
      Expanded(child: ListView.builder(itemBuilder: (context, index) {
        void openMenu() {
          showModalBottomSheet<void>(context: context, builder: (_) => Column(children: [
            Semantics(identifier: 'one.sheet.edit', child: TextButton(onPressed: () {}, child: const Text('Edit'))),
          ]));
        }
        return Semantics(identifier: 'one.row2.${items[index]}', child: ListTile(onTap: openMenu, title: Text(items[index])));
      })),
      // The menu of a row: one menu is open at a time.
      Expanded(child: ListView.builder(itemBuilder: (context, index) => Row(children: [
        Text(items[index]),
        Semantics(identifier: 'one.more.${items[index]}', child: PopupMenuButton<String>(itemBuilder: (context) => [
          PopupMenuItem<String>(value: 'd', child: Semantics(identifier: 'one.popup.delete', child: TextButton(onPressed: () {}, child: const Text('Delete')))),
        ])),
      ]))),
      // Pages and tabs written as a list: one is shown at a time.
      Expanded(child: TabBarView(children: items.map((item) => Semantics(identifier: 'one.tab.next', child: TextButton(onPressed: () {}, child: Text(item)))).toList())),
      Expanded(child: PageView(children: [for (final item in items) Semantics(identifier: 'one.page.next', child: TextButton(onPressed: () {}, child: Text(item)))])),
      Expanded(child: IndexedStack(index: _index, children: List.generate(3, (position) => Semantics(identifier: 'one.stack.next', child: TextButton(onPressed: () {}, child: Text('$position')))))),
      Expanded(child: TabBarView(children: items.map((item) => const TabBody()).toList())),
      // A switch on the index: each case is one row, the default is every other row.
      Expanded(child: ListView.builder(itemBuilder: (context, index) {
        switch (index) {
          case 0:
            return const FirstTile();
          case 1:
            return const SecondTile();
          default:
            return const OtherTile();
        }
      })),
      Expanded(child: ListView.builder(itemBuilder: (context, index) => switch (index) { 0 => const ExprFirst(), _ => const ExprOther() })),
      // The tabs of a tab scaffold are shown one at a time.
      Expanded(child: CupertinoTabScaffold(tabBar: CupertinoTabBar(items: const []), tabBuilder: (context, index) => index == 0 ? const SizedBox() : const TabContent())),
      Expanded(child: IndexedStack(index: _index, children: _pages)),
      Expanded(child: [const PickedLink(), const PickedLink()][_index]),
      Column(children: links),
    ]);
  }
}
