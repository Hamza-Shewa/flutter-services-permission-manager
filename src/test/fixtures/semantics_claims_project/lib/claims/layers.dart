import 'package:flutter/material.dart';

/// Writes one literal identifier.
class ReferencePicker extends StatelessWidget {
  const ReferencePicker({super.key, required this.title});

  final String title;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      identifier: 'claims.layers.reference_picker',
      child: InkWell(onTap: () {}, child: Text(title)),
    );
  }
}

class CarSelect extends StatelessWidget {
  const CarSelect({super.key});

  @override
  Widget build(BuildContext context) => const ReferencePicker(title: 'Car');
}

class ColourSelect extends StatelessWidget {
  const ColourSelect({super.key});

  @override
  Widget build(BuildContext context) => const ReferencePicker(title: 'Colour');
}

/// Built only to call a method on it.
class FilterSheet extends StatelessWidget {
  const FilterSheet({super.key});

  void _open(BuildContext context) => showModalBottomSheet<void>(context: context, builder: (_) => this);

  @override
  Widget build(BuildContext context) {
    return Semantics(
      identifier: 'claims.layers.filter_apply',
      child: TextButton(onPressed: () {}, child: const Text('Apply')),
    );
  }
}

class AppRows extends StatelessWidget {
  const AppRows({super.key, required this.count, required this.widgetBuilder});

  final int count;
  final Widget Function(int index) widgetBuilder;

  @override
  Widget build(BuildContext context) {
    return ListView.builder(itemCount: count, itemBuilder: (context, index) => widgetBuilder(index));
  }
}

class LayersPage extends StatelessWidget {
  const LayersPage({super.key, required this.names});

  final List<String> names;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        // Two wrappers of one widget that writes one literal, on screen together.
        const CarSelect(),
        const ColourSelect(),
        TextButton(onPressed: () => const FilterSheet()._open(context), child: const Text('Filter')),
        Expanded(
          child: AppRows(
            count: names.length,
            widgetBuilder: (index) => Semantics(
              identifier: 'claims.layers.row',
              child: InkWell(onTap: () {}, child: Text(names[index])),
            ),
          ),
        ),
        // A state value that happens to be called index: built once.
        ValueListenableBuilder<int>(
          valueListenable: ValueNotifier<int>(0),
          builder: (context, index, _) => Semantics(
            identifier: 'claims.layers.selected_tab',
            child: InkWell(onTap: () {}, child: Text('$index')),
          ),
        ),
        Expanded(
          child: ListView.builder(
            itemCount: names.length,
            itemBuilder: (context, index) => InkWell(
              onTap: () => showDialog<void>(
                context: context,
                builder: (_) => Semantics(
                  identifier: 'claims.layers.confirm',
                  child: TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('OK')),
                ),
              ),
              child: Text(names[index]),
            ),
          ),
        ),
      ],
    );
  }
}
