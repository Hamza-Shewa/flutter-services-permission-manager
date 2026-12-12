import 'package:flutter/material.dart';

import 'field_with_clear.dart';

class SearchPage extends StatelessWidget {
  const SearchPage({super.key});

  @override
  Widget build(BuildContext context) => SearchField(semanticsIdentifier: 'claims.search.query', onClear: () {});
}

class FilterPage extends StatelessWidget {
  const FilterPage({super.key});

  @override
  Widget build(BuildContext context) => SearchField(semanticsIdentifier: 'claims.filter.query', onClear: () {});
}
